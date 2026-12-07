// Plain-language vocabulary, defined once. Every page uses these words and these definitions.
// Internal names (desk, bond, tail, gates, council, commitment) never appear in the interface.
export const TERMS = {
  analyst: {
    label: "AI analyst",
    def: "A panel of AI models that reads the odds, recent form and squad news, then argues the pick out. It publishes only if the pick passes four quality checks.",
  },
  stake: {
    label: "Analyst's stake",
    def: "20 USDC the analyst locks behind every pick before kickoff. If the pick is wrong, the analyst loses at least half of it: unlockers are paid from it first (up to 1 USDC each) and the rest goes to the forfeited-stake vault.",
  },
  unlock: {
    label: "Unlock pick",
    def: "Pay 1 USDC before kickoff to see the pick and the reasoning. If the pick is wrong, you get your 1 USDC back plus up to 1 USDC from the stake.",
  },
  back: {
    label: "Back this pick",
    def: "Buy the picked outcome on the market. Each share pays 1 USDC if that outcome happens, and 0 if not.",
  },
  edge: {
    label: "Edge vs market",
    def: "The analyst's confidence minus the market's price for the same outcome when the pick was published. Positive means the analyst thinks the market underrates it.",
  },
  checks: {
    label: "Quality checks",
    def: "Four rules checked in code, not by the AI: timing, market depth, evidence and confidence. A pick that fails any of them is never published.",
  },
  pmamm: {
    label: "Priced by pm-AMM",
    def: "Prices come from pm-AMM, an on-chain market maker built for outcomes. Its liquidity shrinks as kickoff approaches, so prices settle down instead of swinging at the last minute.",
  },
  locked: {
    label: "Locked before kickoff",
    def: "A fingerprint (hash) of the pick and its reasoning is written on Solana before kickoff. When the pick is revealed, anyone can check it matches, so it cannot be changed after the fact.",
  },
  calibration: {
    label: "Calibration score",
    def: "How close the analyst's confidence was to what happened (Brier score; lower is better). Shown next to the market's own score on the same matches.",
  },
} as const;
export type TermKey = keyof typeof TERMS;

/** On-chain config (read 2026-12-07 with scripts/debug/read-config.ts): on a loss at least PENALTY_BPS of the stake goes to the
 *  forfeited-stake vault; the rest is shared among unlockers, each share capped at PAYOUT_CAP_BPS of the unlock price, and
 *  anything left over also goes to the vault (programs/precall/src/math.rs loss_split). */
export const PENALTY_BPS = 5000;
export const PAYOUT_CAP_BPS = 10000;

/** What one unlocker gets back after a wrong pick with `n` unlockers: refund + share (raw USDC). Mirrors programs/precall/src/math.rs loss_split. */
export function payoutIfWrong(bondRaw: number, unlockRaw: number, n: number): { refund: number; share: number; total: number } {
  const remaining = bondRaw - Math.floor((bondRaw * PENALTY_BPS) / 10_000);
  const share = n > 0 ? Math.min(Math.floor(remaining / n), Math.floor((unlockRaw * PAYOUT_CAP_BPS) / 10_000)) : 0;
  return { refund: unlockRaw, share, total: unlockRaw + share };
}

export const usd = (raw: number, digits = 2) => (raw / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
export const cents = (p: number) => `${Math.round(p * 100)}¢`;
export const analystName = (deskName: string) => `${deskName} analyst`;
