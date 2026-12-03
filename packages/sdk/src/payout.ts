// Mirrors programs/precall/src/math.rs `loss_split`. Keep the two in sync.
export const BPS = 10_000n;
/// On-chain floor: a losing desk forfeits at least this share of its bond (enforced in update_config).
export const MIN_PENALTY_BPS = 5_000;
export const MAX_PAYOUT_CAP_BPS = 10_000;
export const DEFAULT_PENALTY_BPS = 5_000;
export const DEFAULT_PAYOUT_CAP_BPS = 10_000;

/** User-facing copy for the loss payout. Use verbatim in the UI. */
export const PAYOUT_COPY = {
  lossRule: "Lose, and you get your unlock back plus up to the same again. Half the desk's bond is forfeited no matter what.",
} as const;

export interface LossSplit {
  /** Bond share paid to each unlocker on top of their unlock payment. */
  sharePerUnlocker: bigint;
  /** Penalty + capped-out remainder + rounding dust, sent to the insurance vault at settle. */
  insurance: bigint;
}

export function lossSplit(bond: bigint, unlockPrice: bigint, unlockCount: number, penaltyBps = DEFAULT_PENALTY_BPS, payoutCapBps = DEFAULT_PAYOUT_CAP_BPS): LossSplit {
  const penalty = (bond * BigInt(penaltyBps)) / BPS;
  const remaining = bond - penalty;
  if (unlockCount === 0) return { sharePerUnlocker: 0n, insurance: bond };
  const n = BigInt(unlockCount);
  const proRata = remaining / n;
  const cap = (unlockPrice * BigInt(payoutCapBps)) / BPS;
  const share = proRata < cap ? proRata : cap;
  return { sharePerUnlocker: share, insurance: bond - share * n };
}

/** What one unlocker receives back on a Loss/NoReveal. */
export function lossRefund(unlockPrice: bigint, split: LossSplit): bigint {
  return unlockPrice + split.sharePerUnlocker;
}
