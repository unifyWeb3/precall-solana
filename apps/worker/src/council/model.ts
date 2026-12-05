// The council's single model (user rule: one model for all five roles, no fallback). Set only
// after screening (apps/worker/src/bin/screen-models.ts) on 3 fixtures; README names it too.
import { NvidiaClient, type JsonMode } from "./llm.ts";

// Locked 2026-12-04 after screening 3 candidates x 3 fixtures x 5 roles (research/evidence/council-screen/):
// nemotron 15/15 valid on the first try, median 37 s/call; kimi-k3.1-pro 13/13 returned replies valid
// first try but median 151 s/call and 2 transport failures; mistral-large-4 timed out on 4 of 5 calls.
export const COUNCIL_MODEL: { id: string; jsonMode: JsonMode } | null = { id: "nvidia/nemotron-3-ultra-550b-a55b", jsonMode: "json_schema" };

/** deadlineMs: transient retries never sleep past it (the publish job passes the window end). */
export function councilLlm(opts: { deadlineMs?: number } = {}): NvidiaClient {
  if (!COUNCIL_MODEL) throw new Error("COUNCIL_MODEL is not chosen yet (run screen-models.ts); refusing to guess a model");
  return new NvidiaClient(COUNCIL_MODEL.id, { jsonMode: COUNCIL_MODEL.jsonMode, maxTokens: 6000, deadlineMs: opts.deadlineMs });
}
