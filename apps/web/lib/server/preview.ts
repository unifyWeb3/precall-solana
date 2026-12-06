// Public API preview of a pick (/api/v1/calls). Never the pick itself: no outcome, no confidence,
// no edge (those reveal the pick), even after it is public on chain. Only what a visitor sees before
// unlocking, plus the result once settled.
import "server-only";
import type { CallView, MarketView } from "./chain";
import { phase } from "../status";
import { isPractice } from "../labels";

const RESULT = { none: null, win: "pick_right", loss: "pick_wrong", noReveal: "not_revealed", void: "not_played" } as const;

export function preview(c: CallView, m: MarketView | null, now: number, origin: string) {
  const p = phase(c, now);
  return {
    id: c.call,
    url: `${origin}/call/${c.call}`,
    match: c.label,
    kind: isPractice(c.label) ? "practice" : "real",
    analyst: c.deskName,
    kickoff: new Date(c.lockTs * 1000).toISOString(),
    status: p === "open" ? "open" : p === "settled" ? "settled" : "in_play",
    unlock_open: p === "open",
    stake_usdc: c.bond / 1e6,
    unlock_price_usdc: c.unlockPrice / 1e6,
    unlocks: c.unlockCount,
    market_line_at_publish: c.line ? { home: c.line[0], draw: c.line[1], away: c.line[2] } : null,
    market_now: m && !m.resolved && m.prices ? { home: m.prices[0], draw: m.prices[1], away: m.prices[2] } : null,
    trading_open: Boolean(m && !m.resolved && m.prices),
    final_outcome: m?.resolved ? (m.winningLeg === 255 ? "not_played" : (["home", "draw", "away"][m.winningLeg ?? 0] ?? null)) : null,
    result: RESULT[c.result],
    accounts: { call: c.call, market: c.group },
  };
}
