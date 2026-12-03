// pm-AMM depth model for the liquidity gate. Static pm-AMM invariant (reserves at price p, depth L):
//   u = Phi^-1(p);  y = u*L*p + L*phi(u);  x = y - u*L   (x = YES reserve, y = NO reserve)
// Checked against the SDK: priceFromReserves(x, y, L) == p (scripts/debug/impact.ts).
// Depth decays as L_eff = L0 * sqrt(T - t), so depth at kickoff for a market ending kickoff + 2.5 h
// and opened `leadH` before kickoff is L_dep * sqrt(2.5 / (leadH + 2.5)).
import { estimateSwapOutput, phi, phiInv } from "@pm-amm/sdk/math";

export const SWAP_FEE = 0.02;
export const POST_KICKOFF_H = 2.5;

export function reservesAt(p: number, lEff: number): { x: number; y: number } {
  const u = phiInv(p);
  const y = u * lEff * p + lEff * phi(u);
  return { x: y - u * lEff, y };
}

/** Price move in points from buying `amountRaw` of YES at price p with depth lEff. */
export function impactPts(p: number, lEff: number, amountRaw: number): number {
  const { x, y } = reservesAt(p, lEff);
  return (estimateSwapOutput(x, y, lEff, amountRaw * (1 - SWAP_FEE), "yes").priceAfter - p) * 100;
}

/** Depth at kickoff for `seedRaw` deposited `leadH` hours before kickoff. */
export function lEffAtKickoff(seedRaw: number, leadH: number, lEffPerUnit: number): number {
  return lEffPerUnit * seedRaw * Math.sqrt(POST_KICKOFF_H / (leadH + POST_KICKOFF_H));
}

/** Smallest per-leg seed (raw) so a `tradeRaw` buy moves price p by at most `maxPts` at kickoff. */
export function requiredSeedRaw(p: number, tradeRaw: number, maxPts: number, leadH: number, lEffPerUnit: number): number {
  let lo = 1e3;
  let hi = 1e13;
  for (let i = 0; i < 80; i++) {
    const m = Math.sqrt(lo * hi);
    if (impactPts(p, lEffAtKickoff(m, leadH, lEffPerUnit), tradeRaw) <= maxPts) hi = m;
    else lo = m;
  }
  return Math.ceil(hi);
}
