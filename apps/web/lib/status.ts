// Call status in words (never color alone). Shared by server and client.
import type { CallView } from "./server/chain";
import { OUTCOMES } from "./config";

export const WITHDRAW_AFTER_LOCK_SECS = 15 * 60;
export type Phase = "open" | "locked" | "closed" | "revealed" | "settled";

export function phase(c: Pick<CallView, "lockTs" | "revealed" | "result">, now: number): Phase {
  if (c.result !== "none") return "settled";
  if (c.revealed) return "revealed";
  if (now < c.lockTs) return "open";
  if (now < c.lockTs + WITHDRAW_AFTER_LOCK_SECS) return "locked";
  return "closed";
}

export function dur(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export function statusText(c: Pick<CallView, "lockTs" | "revealed" | "result" | "revealedOutcome">, now: number): { label: string; detail: string; tone: "open" | "neutral" | "win" | "loss" } {
  switch (phase(c, now)) {
    case "open":
      return { label: "Open", detail: `Unlocks close at kickoff, in ${dur(c.lockTs - now)}.`, tone: "open" };
    case "locked":
      return { label: "In play", detail: `Kicked off. Trading closes in ${dur(c.lockTs + WITHDRAW_AFTER_LOCK_SECS - now)}; the pick is revealed after that.`, tone: "neutral" };
    case "closed":
      return { label: "Trading closed", detail: "Trading has closed. The analyst reveals the pick next.", tone: "neutral" };
    case "revealed":
      return { label: `Pick: ${OUTCOMES[c.revealedOutcome ?? 0]}`, detail: "Pick revealed. Waiting for the final score from at least two of three sources.", tone: "neutral" };
    case "settled":
      return c.result === "win"
        ? { label: "Pick right", detail: "The pick was right. The analyst keeps the stake.", tone: "win" }
        : c.result === "loss"
          ? { label: "Pick wrong", detail: "The pick was wrong. The analyst's stake paid back everyone who unlocked it.", tone: "loss" }
          : c.result === "noReveal"
            ? { label: "Not revealed", detail: "The analyst never revealed the pick, so the stake paid the unlockers.", tone: "loss" }
            : { label: "Not played", detail: "Match not played. Everyone was refunded.", tone: "neutral" };
  }
}

export const GATE_NAMES = ["Timing", "Liquidity", "Evidence", "Confidence"] as const;
export const gatesPassed = (bitmap: number | null) => (bitmap === null ? null : GATE_NAMES.filter((_, i) => bitmap & (1 << i)));
