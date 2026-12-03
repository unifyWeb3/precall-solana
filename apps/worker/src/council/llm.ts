// The one model interface the council uses. Swap providers by implementing LlmClient.
// Provider today: NVIDIA's hosted API, OpenAI-compatible (docs.api.nvidia.com/nim/reference/llm-apis:
// POST https://integrate.api.nvidia.com/v1/chat/completions, Authorization: Bearer <key>).
// Rules (user, 2026-12-03): one model for all roles, no fallback model; every response validated
// with Zod; one retry on malformed output, a second failure counts as no vote; sequential calls
// with backoff on 429; each role's output cached on disk so a rerun never pays twice.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export type JsonMode = "json_schema" | "json_object" | "prompt";

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}
export interface LlmResult<T> {
  value: T | null; // null = no valid output after the retry
  model: string;
  attempts: number; // model calls actually made (0 when served from cache)
  cached: boolean;
  usage: LlmUsage;
  /** Valid JSON on the first reply (kept for cached results). */
  firstTryValid: boolean;
  /** Wall time of the model calls, ms (from the original call for cached results). */
  ms?: number;
  error?: string;
}
export interface LlmClient {
  readonly provider: string;
  readonly model: string;
  completeJson<T>(req: { system: string; user: string; schema: z.ZodType<T>; schemaName: string }): Promise<LlmResult<T>>;
}

const CACHE_DIR = path.resolve(import.meta.dirname, "../../cache/llm");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Strip a ```json fence or leading prose and parse the first JSON object. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1]! : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const a = body.indexOf("{");
    const b = body.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(body.slice(a, b + 1));
    throw new Error("no JSON object in response");
  }
}

export class NvidiaClient implements LlmClient {
  readonly provider = "nvidia";
  constructor(
    readonly model: string,
    private readonly opts: { apiKey?: string; baseUrl?: string; jsonMode?: JsonMode; maxTokens?: number; temperature?: number; cache?: boolean } = {},
  ) {
    if (!model) throw new Error("NvidiaClient: model id required");
  }

  private get apiKey(): string {
    const k = this.opts.apiKey ?? process.env.NVIDIA_API_KEY;
    if (!k) throw new Error("NVIDIA_API_KEY is not set in precall-solana/.env");
    return k;
  }

  private async post(body: Record<string, unknown>): Promise<{ text: string; usage: LlmUsage }> {
    const url = `${this.opts.baseUrl ?? "https://integrate.api.nvidia.com/v1"}/chat/completions`;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300_000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const ra = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(60_000, 2000 * 2 ** attempt));
        continue;
      }
      const raw = await res.text();
      if (!res.ok) throw new Error(`NVIDIA ${res.status}: ${raw.slice(0, 300)}`);
      const j = JSON.parse(raw);
      const text = j?.choices?.[0]?.message?.content ?? "";
      return { text: String(text), usage: { promptTokens: j?.usage?.prompt_tokens ?? 0, completionTokens: j?.usage?.completion_tokens ?? 0 } };
    }
  }

  async completeJson<T>(req: { system: string; user: string; schema: z.ZodType<T>; schemaName: string }): Promise<LlmResult<T>> {
    const mode = this.opts.jsonMode ?? "json_schema";
    const jsonSchema = z.toJSONSchema(req.schema);
    const key = crypto.createHash("sha256").update(JSON.stringify([this.provider, this.model, mode, req.schemaName, req.system, req.user])).digest("hex");
    const file = path.join(CACHE_DIR, `${key}.json`);
    if (this.opts.cache !== false && fs.existsSync(file)) {
      const hit = JSON.parse(fs.readFileSync(file, "utf8")) as LlmResult<T>;
      return { ...hit, firstTryValid: hit.firstTryValid ?? (hit.value !== null && hit.attempts === 1), cached: true, attempts: 0 };
    }

    const system = `${req.system}\n\nReply with one JSON object only, no prose, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
    const messages: { role: string; content: string }[] = [
      { role: "system", content: system },
      { role: "user", content: req.user },
    ];
    const body: Record<string, unknown> = { model: this.model, messages, temperature: this.opts.temperature ?? 0.2, max_tokens: this.opts.maxTokens ?? 4096 };
    if (mode === "json_schema") body.response_format = { type: "json_schema", json_schema: { name: req.schemaName, schema: jsonSchema, strict: true } };
    if (mode === "json_object") body.response_format = { type: "json_object" };

    const usage: LlmUsage = { promptTokens: 0, completionTokens: 0 };
    let error = "";
    let attempts = 0;
    const t0 = Date.now();
    for (; attempts < 2; ) {
      attempts++;
      let r: { text: string; usage: LlmUsage };
      try {
        r = await this.post(body);
      } catch (e) {
        // Transport/HTTP failure after backoff: no output was produced, so nothing is cached and
        // a rerun may try again; for this run the role has no vote.
        return { value: null, model: this.model, attempts, cached: false, usage, firstTryValid: false, ms: Date.now() - t0, error: `http: ${(e as Error).message.slice(0, 200)}` };
      }
      usage.promptTokens += r.usage.promptTokens;
      usage.completionTokens += r.usage.completionTokens;
      try {
        const parsed = req.schema.safeParse(extractJson(r.text));
        if (parsed.success) {
          const out: LlmResult<T> = { value: parsed.data, model: this.model, attempts, cached: false, usage, firstTryValid: attempts === 1, ms: Date.now() - t0 };
          fs.mkdirSync(CACHE_DIR, { recursive: true });
          fs.writeFileSync(file, JSON.stringify(out, null, 2));
          return out;
        }
        error = `schema: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ").slice(0, 300)}`;
      } catch (e) {
        error = `parse: ${(e as Error).message}`;
      }
      // One retry: show the model its output and the validation error.
      messages.push({ role: "assistant", content: r.text.slice(0, 4000) }, { role: "user", content: `That reply was invalid (${error}). Reply again with only the JSON object.` });
    }
    const out: LlmResult<T> = { value: null, model: this.model, attempts, cached: false, usage, firstTryValid: false, ms: Date.now() - t0, error };
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out, null, 2)); // a failed role is also not re-paid
    return out;
  }
}
