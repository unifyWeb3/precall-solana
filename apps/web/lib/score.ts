// Edge and Brier against the market line (shared by server and client; no secrets).
export const bpsToPct = (bps: number) => bps / 100;

/** Edge in percentage points: the desk's confidence minus the pm-AMM price of the called leg at publish. */
export function edgePts(confidenceBps: number, line: [number, number, number] | null, pick: number | null): number | null {
  if (!line || pick === null || pick < 0 || pick > 2) return null;
  return confidenceBps / 100 - line[pick]! * 100;
}

/** Binary Brier (0 best, 1 worst) for "pick happens with probability p". Same rule the program uses on chain. */
export const brier = (p: number, hit: boolean) => (hit ? 1 - p : p) ** 2;

export interface ScoredCall {
  confidenceBps: number;
  line: [number, number, number] | null;
  pick: number | null;
  resolved: number | null; // 0..2, 255 cancelled
}
/** Desk vs market line on the same settled calls: both Briers, edge average, beat-the-line count. */
export function versusLine(calls: ScoredCall[]) {
  const scored = calls.filter((c) => c.line && c.pick !== null && c.resolved !== null && c.resolved <= 2);
  if (!scored.length) return { n: 0, deskBrier: null, marketBrier: null, avgEdge: null, hits: 0 };
  let d = 0;
  let m = 0;
  let e = 0;
  let hits = 0;
  for (const c of scored) {
    const hit = c.pick === c.resolved;
    if (hit) hits++;
    d += brier(c.confidenceBps / 10_000, hit);
    m += brier(c.line![c.pick!]!, hit);
    e += edgePts(c.confidenceBps, c.line, c.pick)!;
  }
  return { n: scored.length, deskBrier: d / scored.length, marketBrier: m / scored.length, avgEdge: e / scored.length, hits };
}

export interface SettledEconomics {
  result: "win" | "loss" | "noReveal" | "void";
  bondRaw: number;
  unlockRaw: number;
  unlockCount: number;
}

/**
 * Desk net per settled pick, in raw units, mirroring claim.rs `claim_desk`:
 * Win returns bond + unlock revenue (net +unlock revenue vs the stake locked);
 * Loss/NoReveal pays the desk nothing (net -bond); Void returns the bond (net 0,
 * unlock payments are refunded to unlockers instead).
 */
export function deskNetRaw(c: SettledEconomics): number {
  if (c.result === "win") return c.unlockRaw * c.unlockCount;
  if (c.result === "loss" || c.result === "noReveal") return -c.bondRaw;
  return 0;
}

/** ROI on settled stakes: total desk net / total bond on settled picks. Null with no settled picks. */
export function deskRoi(calls: SettledEconomics[]): number | null {
  const settled = calls.filter((c) => c.bondRaw > 0);
  const bonded = settled.reduce((a, c) => a + c.bondRaw, 0);
  if (bonded <= 0) return null;
  return settled.reduce((a, c) => a + deskNetRaw(c), 0) / bonded;
}

/**
 * Small-sample shrunk win rate: raw win rate scaled by n/(n+4).
 * With one pick a 100% record shows as 20% — the shrinkage is the point:
 * early records say very little, and the display should not pretend otherwise.
 */
export function shrunkWinRate(wins: number, losses: number): number | null {
  const n = wins + losses;
  if (n <= 0) return null;
  return (wins / n) * (n / (n + 4));
}

export const fmtUsdc = (raw: number) => `${(raw / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDC`;
export const fmtPct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
