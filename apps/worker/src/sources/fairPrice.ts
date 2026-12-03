// Independent fair 1X2 prices for market launch. Never the council's own estimate: the council's
// edge is measured against this price (gates.config.ts confidence.minEdgePts).
// Source: DraftKings moneylines in ESPN's match summary (`pickcenter`), de-vigged proportionally.
// Present for 58/58 fixtures Dec 3-8 (research/evidence/gate-analysis.json).
import { z } from "zod";

const OddsSide = z.object({ moneyLine: z.coerce.number().optional().nullable() }).passthrough();
const Pick = z
  .object({
    provider: z.object({ name: z.string().optional().nullable() }).passthrough().optional().nullable(),
    homeTeamOdds: OddsSide.optional().nullable(),
    drawOdds: OddsSide.optional().nullable(),
    awayTeamOdds: OddsSide.optional().nullable(),
  })
  .passthrough();
export const EspnSummaryOdds = z.object({ pickcenter: z.array(Pick).optional().nullable() }).passthrough();

/** American moneyline -> implied probability (includes the bookmaker margin). */
export function impliedFromMoneyline(ml: number): number {
  if (!Number.isFinite(ml) || ml === 0) throw new Error(`bad moneyline ${ml}`);
  return ml > 0 ? 100 / (ml + 100) : -ml / (-ml + 100);
}

export interface FairPrice {
  source: string;
  /** home, draw, away; sums to 1 */
  probs: [number, number, number];
  overround: number;
}

/** Proportional de-vig: divide each implied probability by their sum. */
export function devig(implied: [number, number, number]): [number, number, number] {
  const s = implied[0] + implied[1] + implied[2];
  return implied.map((p) => p / s) as [number, number, number];
}

export function fairPriceFromEspnSummary(summary: unknown): FairPrice | null {
  const parsed = EspnSummaryOdds.safeParse(summary);
  if (!parsed.success) return null;
  for (const p of parsed.data.pickcenter ?? []) {
    const ml = [p.homeTeamOdds?.moneyLine, p.drawOdds?.moneyLine, p.awayTeamOdds?.moneyLine];
    if (!ml.every((x): x is number => typeof x === "number" && Number.isFinite(x) && x !== 0)) continue;
    const implied = ml.map(impliedFromMoneyline) as [number, number, number];
    return { source: `${p.provider?.name ?? "bookmaker"} via ESPN`, probs: devig(implied), overround: implied[0] + implied[1] + implied[2] - 1 };
  }
  return null;
}

export async function fetchEspnSummary(league: string, eventId: string): Promise<unknown> {
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/summary?event=${eventId}`);
  if (!res.ok) throw new Error(`ESPN summary ${eventId}: HTTP ${res.status}`);
  return res.json();
}
