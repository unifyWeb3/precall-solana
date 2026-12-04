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

/**
 * ESPN's public site API is served from two hosts with the same JSON (checked 2026-12-04 with
 * scripts/debug/espn-host-compare.ts: same keys, fair price and evidence ids). site.api.espn.com
 * (Akamai) timed out from this machine on 2026-12-04 while site.web.api.espn.com answered, so each
 * request tries both, 3 rounds, 30 s timeout. Throws if every attempt fails (never stale data).
 */
export const ESPN_HOSTS = ["https://site.api.espn.com", "https://site.web.api.espn.com"];
export async function fetchEspnSummary(league: string, eventId: string, rounds = 3): Promise<{ body: unknown; host: string }> {
  const errors: string[] = [];
  for (let r = 0; r < rounds; r++) {
    for (const host of ESPN_HOSTS) {
      try {
        const res = await fetch(`${host}/apis/site/v2/sports/soccer/${league}/summary?event=${eventId}`, { signal: AbortSignal.timeout(30_000) });
        if (res.ok) return { body: await res.json(), host };
        errors.push(`${host} HTTP ${res.status}`);
      } catch (e) {
        errors.push(`${host} ${(e as Error).message}`);
      }
    }
    await new Promise((res) => setTimeout(res, 3_000 * (r + 1)));
  }
  throw new Error(`ESPN summary ${eventId} unavailable: ${errors.slice(-2).join("; ")}`);
}
