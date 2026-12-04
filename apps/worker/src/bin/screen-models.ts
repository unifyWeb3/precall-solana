// Pick the council model: run the full five-role council with each candidate on the same 3
// fixtures and score instruction-following on our fixed vote JSON.
//   tsx apps/worker/src/bin/screen-models.ts <model> [<model> ...]
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { buildPacket } from "../council/evidence.ts";
import { runCouncil } from "../council/council.ts";
import { NvidiaClient, type JsonMode } from "../council/llm.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const FIXTURES = ["401879213", "401884716", "401882785"]; // CHE v LIV, Leverkusen v Gladbach, Athletic v Real Madrid
const packets = FIXTURES.map((id) => buildPacket(id, JSON.parse(fs.readFileSync(path.join(ROOT, `apps/worker/cache/espn/summary-${id}.json`), "utf8")), new Date()));

async function probeMode(model: string): Promise<JsonMode> {
  for (const mode of ["json_schema", "json_object"] as const) {
    console.log(`${model}: probing ${mode}`);
    let res: Response;
    try {
      res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
      signal: AbortSignal.timeout(120_000),
      method: "POST",
      headers: { authorization: `Bearer ${process.env.NVIDIA_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: 50,
        messages: [{ role: "user", content: 'Reply {"ok": true}' }],
        response_format: mode === "json_schema" ? { type: "json_schema", json_schema: { name: "t", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } } } : { type: "json_object" },
      }),
    });
    } catch (e) {
      console.log(`${model}: ${mode} -> ${(e as Error).name}; treating as unsupported`);
      continue;
    }
    if (res.ok) return mode;
    console.log(`${model}: ${mode} -> HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  }
  return "prompt";
}

fs.mkdirSync(path.join(ROOT, "research/evidence/council-screen"), { recursive: true });
const report: Record<string, unknown>[] = [];
for (const model of process.argv.slice(2)) {
  const mode = await probeMode(model);
  const llm = new NvidiaClient(model, { jsonMode: mode, maxTokens: 6000 });
  const t0 = Date.now();
  let firstTry = 0, valid = 0, calls = 0, citeOk = 0, citeAll = 0, abstain = 0, prompt = 0, completion = 0;
  const errors: string[] = [];
  const latencies: number[] = [];
  for (const p of packets) {
    try {
      const run = await runCouncil(p, llm);
      const ids = new Set(p.items.map((i) => i.id));
      for (const c of run.calls) {
        calls++;
        if (c.ok) valid++;
        if (c.firstTryValid) firstTry++;
        if (c.ms !== undefined) latencies.push(c.ms);
        console.log(`${model} ${p.eventId} ${c.role}: ${c.ok ? "valid" : "NO VOTE"}${c.firstTryValid ? " (first try)" : ""}${c.cached ? " [cache]" : ""} ${c.ms !== undefined ? `${Math.round(c.ms / 1000)}s` : ""}${c.error ? ` ${c.error.slice(0, 120)}` : ""}`);
        prompt += c.usage.promptTokens;
        completion += c.usage.completionTokens;
        if (c.error) errors.push(`${p.eventId}/${c.role}: ${c.error.slice(0, 120)}`);
      }
      for (const v of Object.values(run.votes)) {
        if (!v) continue;
        if (v.outcome === "abstain") abstain++;
        citeAll += v.citations.length;
        citeOk += v.citations.filter((c) => ids.has(c)).length;
      }
      fs.mkdirSync(path.join(ROOT, "research/evidence/council-screen"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, `research/evidence/council-screen/${model.replace("/", "__")}-${p.eventId}.json`), JSON.stringify(run, null, 2));
    } catch (e) {
      errors.push(`${p.eventId}: ${(e as Error).message.slice(0, 200)}`);
      console.log(`${model} ${p.eventId}: council run threw: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  latencies.sort((a, b) => a - b);
  const row = { model, jsonMode: mode, calls, valid, firstTry, firstTryRate: calls ? +(firstTry / calls).toFixed(3) : null, medianSecondsPerCall: latencies.length ? Math.round(latencies[Math.floor(latencies.length / 2)]! / 1000) : null, latencySamples: latencies.length, citationValidity: citeAll ? +(citeOk / citeAll).toFixed(3) : null, abstainVotes: abstain, promptTokens: prompt, completionTokens: completion, seconds: Math.round((Date.now() - t0) / 1000), errors };
  console.log(JSON.stringify(row));
  report.push(row);
}
fs.writeFileSync(path.join(ROOT, `research/evidence/council-screen/screen-${process.argv.slice(2).map((m) => m.split("/")[1]).join("+")}-${Date.now()}.json`), JSON.stringify(report, null, 2));
