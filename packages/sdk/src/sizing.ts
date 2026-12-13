// Model size hint for backing a pick: quarter-Kelly on the desk's edge over the market,
// scaled by confidence and clamped. Display math only — the program never enforces a size,
// and nothing here is financial advice. All inputs/outputs in basis points (10,000 = 100%).

/** Hard cap on the hint, as a share of bankroll: 5%. */
export const MAX_SUGGESTED_SIZE_BPS = 500;
/** Fraction of full Kelly to use. Quarter-Kelly is deliberately conservative. */
export const KELLY_FRACTION = 0.25;

/**
 * Suggested backing size in bps of bankroll.
 * Full Kelly for a binary outcome bought at `priceBps` with edge `edgeBps`
 * (model probability minus market price, in bps) is edge / (10000 - price).
 * The hint scales that by confidence/10000 and by KELLY_FRACTION, then clamps to
 * [0, MAX_SUGGESTED_SIZE_BPS]. No edge (or a price of 100%) means no hint.
 */
export function suggestedSizeBps(edgeBps: number, confidenceBps: number, priceBps = 5_000): number {
  if (!Number.isFinite(edgeBps) || !Number.isFinite(confidenceBps) || !Number.isFinite(priceBps)) return 0;
  if (edgeBps <= 0 || priceBps >= 10_000 || confidenceBps <= 0) return 0;
  const price = Math.min(Math.max(priceBps, 0), 9_999);
  const confidence = Math.min(confidenceBps, 10_000) / 10_000;
  const fullKelly = edgeBps / (10_000 - price);
  const hint = fullKelly * confidence * KELLY_FRACTION;
  return Math.round(Math.min(Math.max(hint, 0), MAX_SUGGESTED_SIZE_BPS / 10_000) * 10_000);
}

/** Apply a size hint (bps of bankroll) to a bankroll in base units. Floors, never rounds up. */
export function sizedAmount(bankrollRaw: bigint, sizeBps: number): bigint {
  if (bankrollRaw <= 0n || sizeBps <= 0) return 0n;
  const bps = BigInt(Math.min(Math.round(sizeBps), 10_000));
  return (bankrollRaw * bps) / 10_000n;
}
