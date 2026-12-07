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

/** Council totals from the same evidence files, as of the deploy (`at`). */
export const councilCounts = (): { studied: number; published: number; passedOn: number; passedKickedOff: number; at: string } => {
  const c = (snapshot as { counts?: { studied: number; published: number; passedOn: number; passedKickedOff: number } }).counts ?? { studied: 0, published: 0, passedOn: 0, passedKickedOff: 0 };
  return { ...c, at: snapshot.at as string };
};
