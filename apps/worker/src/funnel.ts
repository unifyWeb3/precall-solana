// Code-only funnel (no model calls): timing, odds/fair price, evidence fields and liquidity, per
// desk. Only fixtures that pass go to the council. Thresholds come from gates.config.ts unchanged.
import { DESK_GATES, FUNNEL, type DeskId } from "./council/gates.config.ts";
import { buildPacket } from "./council/evidence.ts";
import { requiredSeedRaw } from "./sources/liquidity.ts";

export type Fixture = { kickoff: string; league: string; eventId: string; home: string; away: string };
export const STAGES = ["window", "timing", "odds", "evidence", "liquidity"] as const;
export type Stage = (typeof STAGES)[number];

export interface FunnelRow {
  fixture: Fixture;
  /** First stage failed per desk, or "pass". */
  result: Record<DeskId, Stage | "pass">;
  reason: Record<DeskId, string>;
  fair?: [number, number, number];
  /** Per-leg seed (mUSDC) the cheapest callable leg needs for the liquidity gate. */
  seedUsdc?: number;
  /** Evidence audit detail for this candidate: packet providers and topic tags present. */
  providers?: string[];
  tags?: string[];
}

const U = 1_000_000;

export function funnelFixture(f: Fixture, summary: unknown | null, now: Date, finishBefore: Date): FunnelRow {
  const result = {} as FunnelRow["result"];
  const reason = {} as FunnelRow["reason"];
  const row: FunnelRow = { fixture: f, result, reason };
  const kick = Date.parse(f.kickoff);
  for (const id of Object.keys(DESK_GATES) as DeskId[]) {
    const g = DESK_GATES[id].gates;
    const fail = (s: Stage, why: string) => ((result[id] = s), (reason[id] = why));
    if (kick + 2 * 3_600_000 > finishBefore.getTime()) { fail("window", "finishes after the demo window"); continue; }
    // Timing: the council must still be able to commit at least minLeadMin before kickoff.
    if (kick - g.timing.minLeadMin * 60_000 <= now.getTime()) { fail("timing", `kickoff within ${g.timing.minLeadMin} min or past`); continue; }
    let packet;
    try {
      packet = summary ? buildPacket(f.eventId, summary, now) : null;
    } catch (e) {
      packet = null;
      reason[id] = (e as Error).message;
    }
    if (!packet?.fair) { fail("odds", "no bookmaker 1X2 odds"); continue; }
    row.fair = packet.fair.probs;
    row.providers = [...packet.providers];
    row.tags = [...new Set(packet.items.flatMap((i) => i.tags))];
    const formBoth = packet.items.some((i) => i.id.startsWith("form.home.")) && packet.items.some((i) => i.id.startsWith("form.away."));
    const missing = g.evidence.requiredFields.filter((k) => (k === "lastFiveBothTeams" ? !formBoth : !packet.present.has(k as never)));
    if (missing.length || packet.providers.size < g.evidence.minProviders) { fail("evidence", `missing ${missing.join(", ") || "providers"}`); continue; }
    // Liquidity: some leg the desk could still call (market price <= maxConfidence - minEdge) can
    // be seeded within the per-leg cap so a reference tail moves it <= maxImpactPtsAtKickoff.
    const seeds = packet.fair.probs
      .filter((p) => p <= g.confidence.maxConfidence - g.confidence.minEdgePts / 100)
      .map((p) => requiredSeedRaw(p, g.liquidity.referenceTradeUsdc * U, g.liquidity.maxImpactPtsAtKickoff, FUNNEL.plannedMarketLeadH, FUNNEL.lEffPerUsdcAtDeposit) / U);
    const cheapest = Math.min(...seeds);
    row.seedUsdc = Math.round(cheapest);
    if (!(cheapest <= FUNNEL.maxSeedPerLegUsdc)) { fail("liquidity", `needs ${Math.round(cheapest)} mUSDC/leg > ${FUNNEL.maxSeedPerLegUsdc}`); continue; }
    result[id] = "pass";
    reason[id] = "";
  }
  return row;
}

export function stageCounts(rows: FunnelRow[], desk: DeskId): Record<string, number> {
  const out: Record<string, number> = { fixtures: rows.length };
  let alive = rows;
  for (const s of STAGES) {
    alive = alive.filter((r) => r.result[desk] !== s);
    out[`after ${s}`] = alive.length;
  }
  return out;
}
