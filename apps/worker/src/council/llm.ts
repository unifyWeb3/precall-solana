// The one model interface the council uses. Swap providers by implementing LlmClient.
// Provider today: NVIDIA's hosted API, OpenAI-compatible (docs.api.nvidia.com/nim/reference/llm-apis:
// POST https://integrate.api.nvidia.com/v1/chat/completions, Authorization: Bearer <key>).
// Rules (user, 2026-12-03): one model for all roles, no fallback model; every response validated
// with Zod; one retry on malformed output, a second failure counts as no vote; backoff on 429;
// each role's output cached on disk so a rerun never pays twice. (Voting roles run in parallel since
// 2026-12-12; the 429/transient backoff below is per-call, so concurrent roles retry independently.)
// Transient failures (user, 2026-12-05): a 503 (any 5xx), 429, timeout or dropped connection is
// not a vote. It is retried up to 3 times, after 5 s, 20 s and 60 s, and never past the run's
// deadline (the publish window end). Every retry is logged with the role and kept in the result.
// Malformed JSON keeps the rule above (one retry with the validation error, then no vote).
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
  /** Transient-failure retries made for this result (empty when none). */
  retries: LlmRetry[];
}
export interface LlmRetry {
  at: string;
  reason: string;
  waitMs: number;
}
/** 5 s, 20 s, 60 s: at most 3 retries of a 5xx / 429 / timeout / dropped connection. */
export const TRANSIENT_RETRY_MS = [5_000, 20_000, 60_000] as const;
export interface LlmClient {
  readonly provider: string;
  readonly model: string;
  completeJson<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;
}
export interface LlmRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  schemaName: string;
  /** For logs only (e.g. "401884716 tactical"). */
  label?: string;
}

/** HTTP status or thrown error -> transient (retry) or not. */
export function isTransient(e: unknown): boolean {
  if (e instanceof HttpError) return e.status === 429 || e.status >= 500;
  const err = e as { name?: string; message?: string; cause?: { code?: string } };
  // AbortSignal.timeout -> TimeoutError; undici dropped socket / reset / DNS -> TypeError "fetch failed".
  return err?.name === "TimeoutError" || err?.name === "AbortError" || /fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|terminated|other side closed/i.test(`${err?.message ?? ""} ${err?.cause?.code ?? ""}`);
}
export class HttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
    readonly retryAfterMs?: number,
  ) {
    super(`NVIDIA ${status}: ${body.slice(0, 300)}`);
  }
}

/** Run fn, retrying transient failures on TRANSIENT_RETRY_MS; never sleeps past deadlineMs. */
export async function withTransientRetry<R>(fn: () => Promise<R>, opts: { label?: string; deadlineMs?: number; onRetry?: (r: LlmRetry) => void; sleep?: (ms: number) => Promise<void>; delays?: readonly number[] } = {}): Promise<R> {
  const delays = opts.delays ?? TRANSIENT_RETRY_MS;
  const nap = opts.sleep ?? sleep;
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!isTransient(e) || i >= delays.length) throw e;
      const wait = Math.max(delays[i]!, e instanceof HttpError && e.status === 429 ? (e.retryAfterMs ?? 0) : 0);
      if (opts.deadlineMs && Date.now() + wait >= opts.deadlineMs) throw new Error(`${(e as Error).message.slice(0, 160)} (no retry: past the run deadline ${new Date(opts.deadlineMs).toISOString()})`);
      const r: LlmRetry = { at: new Date().toISOString(), reason: (e as Error).message.slice(0, 160), waitMs: wait };
      opts.onRetry?.(r);
      await nap(wait);
    }
  }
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
    private readonly opts: { apiKey?: string; baseUrl?: string; jsonMode?: JsonMode; maxTokens?: number; temperature?: number; cache?: boolean; timeoutMs?: number; /** epoch ms: no transient retry sleeps past it (publish window end) */ deadlineMs?: number; retryDelaysMs?: readonly number[] } = {},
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
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 300_000),
    });
    const raw = await res.text();
    if (!res.ok) {
      const ra = Number(res.headers.get("retry-after"));
      throw new HttpError(res.status, raw, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
    }
    const j = JSON.parse(raw);
    const text = j?.choices?.[0]?.message?.content ?? "";
    return { text: String(text), usage: { promptTokens: j?.usage?.prompt_tokens ?? 0, completionTokens: j?.usage?.completion_tokens ?? 0 } };
  }

  async completeJson<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    const mode = this.opts.jsonMode ?? "json_schema";
    const jsonSchema = z.toJSONSchema(req.schema);
    const key = crypto.createHash("sha256").update(JSON.stringify([this.provider, this.model, mode, req.schemaName, req.system, req.user])).digest("hex");
    const file = path.join(CACHE_DIR, `${key}.json`);
    if (this.opts.cache !== false && fs.existsSync(file)) {
      const hit = JSON.parse(fs.readFileSync(file, "utf8")) as LlmResult<T>;
      return { ...hit, firstTryValid: hit.firstTryValid ?? (hit.value !== null && hit.attempts === 1), cached: true, attempts: 0, retries: [] };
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
    let attempts = 0; // HTTP requests made, transient retries included
    let replies = 0; // model replies received (malformed-JSON rule: at most 2)
    const retries: LlmRetry[] = [];
    const t0 = Date.now();
    for (; replies < 2; ) {
      let r: { text: string; usage: LlmUsage };
      try {
        r = await withTransientRetry(
          () => {
            attempts++;
            return this.post(body);
          },
          {
            label: req.label,
            deadlineMs: this.opts.deadlineMs,
            delays: this.opts.retryDelaysMs,
            onRetry: (x) => {
              retries.push(x);
              console.log(`${new Date().toISOString()} RETRY ${req.label ?? req.schemaName} #${retries.length} in ${x.waitMs / 1000}s: ${x.reason}`);
            },
          },
        );
        replies++;
      } catch (e) {
        // Still failing after the transient retries (or a non-transient HTTP error): no output, so
        // nothing is cached and a rerun may try again; for this run the role has no vote.
        return { value: null, model: this.model, attempts, cached: false, usage, firstTryValid: false, ms: Date.now() - t0, error: `http: ${(e as Error).message.slice(0, 200)}`, retries };
      }
      usage.promptTokens += r.usage.promptTokens;
      usage.completionTokens += r.usage.completionTokens;
      try {
        const parsed = req.schema.safeParse(extractJson(r.text));
        if (parsed.success) {
          const out: LlmResult<T> = { value: parsed.data, model: this.model, attempts, cached: false, usage, firstTryValid: replies === 1, ms: Date.now() - t0, retries };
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
    const out: LlmResult<T> = { value: null, model: this.model, attempts, cached: false, usage, firstTryValid: false, ms: Date.now() - t0, error, retries };
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out, null, 2)); // a failed role is also not re-paid
    return out;
  }
}
