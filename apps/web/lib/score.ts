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

export const fmtUsdc = (raw: number) => `${(raw / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDC`;
export const fmtPct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
