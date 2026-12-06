// "Passed on": matches the analysts looked at and chose not to pick. Built by scripts/gen-passed.mjs
// (kicked-off fixtures only); filtered again here at render time, so nothing shows before kickoff.
import "server-only";
import snapshot from "../passed.generated.json" with { type: "json" };

export type PassCategory = "agreement" | "edge" | "veto" | "confidence" | "timing" | "other";
export interface Passed {
  eventId: string;
  kickoff: string;
  home: string;
  away: string;
  desks: Partial<Record<"sharp" | "volume", PassCategory>>;
}
export const PASS_TEXT: Record<PassCategory, string> = {
  agreement: "not enough agreement",
  edge: "edge too small",
  veto: "risk veto",
  confidence: "not confident enough",
  timing: "too early to call",
  other: "didn't pass the checks",
};

export function passedOn(now = Date.now()): Passed[] {
  return (snapshot.passed as Passed[]).filter((p) => Date.parse(p.kickoff) <= now);
}
