// The council's single model (user rule: one model for all five roles, no fallback). Set only
// after screening (apps/worker/src/bin/screen-models.ts) on 3 fixtures; README names it too.
import { NvidiaClient, type JsonMode } from "./llm.ts";

export const COUNCIL_MODEL: { id: string; jsonMode: JsonMode } | null = null; // pending screening: NVIDIA key rejected (401)

export function councilLlm(): NvidiaClient {
  if (!COUNCIL_MODEL) throw new Error("COUNCIL_MODEL is not chosen yet (run screen-models.ts); refusing to guess a model");
  return new NvidiaClient(COUNCIL_MODEL.id, { jsonMode: COUNCIL_MODEL.jsonMode, maxTokens: 6000 });
}
