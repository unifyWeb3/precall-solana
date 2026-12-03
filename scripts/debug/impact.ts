// Model: reserves at price p for depth L (pm-AMM static invariant), check against the SDK, then
// the price impact of a 10 mUSDC buy at kickoff for seed d per leg and market lead time.
import { estimateSwapOutput, phiInv, phi, poolValue, priceFromReserves } from "@pm-amm/sdk/math";
const resAt = (p: number, L: number) => { const u = phiInv(p); const y = u * L * p + L * phi(u); return { x: y - u * L, y }; };
for (const p of [0.25, 0.46]) { const { x, y } = resAt(p, 1e6); console.log("p", p, "price(x,y)", priceFromReserves(x, y, 1e6).toFixed(4), "price(y,x)", priceFromReserves(y, x, 1e6).toFixed(4), "poolValue/L", (poolValue(p, 1e6) / 1e6).toFixed(4), "x+y / L", ((x + y) / 1e6).toFixed(4)); }
// live calibration: deposit 20e6 at ~T=8100s gave L0 351118 => lEff_dep = 351118*sqrt(8100)
console.log("live lEff_dep/d", (351118 * Math.sqrt(8100)) / 20e6);
const K = 1.5; // conservative lEff-at-deposit per raw unit deposited (live: 1.58)
const impact = (p: number, lEff: number, amt: number) => { const { x, y } = resAt(p, lEff); return (estimateSwapOutput(x, y, lEff, amt * 0.98, "yes").priceAfter - p) * 100; };
for (const leadH of [6, 12, 24]) for (const p of [0.25, 0.46, 0.65]) {
  let lo = 1e6, hi = 1e10; // raw deposit per leg
  const at = (d: number) => impact(p, K * d * Math.sqrt(2.5 / (leadH + 2.5)), 10e6);
  for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (at(m) <= 5) hi = m; else lo = m; }
  console.log(`lead ${leadH}h p ${p}: seed/leg for <=5pt impact ${(hi / 1e6).toFixed(1)} mUSDC (impact at 20 mUSDC seed: ${at(20e6).toFixed(1)} pts)`);
}
