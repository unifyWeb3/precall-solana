// The product's size limits, shown on Home ("Small on purpose"). The faucet route uses the faucet
// values directly; apps/worker/test/caps.test.ts fails if the rest drift from the worker's constants
// (CALL_TERMS, FUNNEL, practice rounds). Raw amounts are 6-decimal test USDC.
export const CAPS = {
  stakeRaw: 20_000_000, // analyst stake per pick (worker CALL_TERMS.bondRaw)
  unlockRaw: 1_000_000, // unlock price (worker CALL_TERMS.unlockPriceRaw)
  payoutCapBps: 10_000, // extra paid to each unlocker on a wrong pick, as a share of the unlock price (Config)
  maxSeedPerLegUsdc: 400, // most house liquidity in one outcome (worker FUNNEL.maxSeedPerLegUsdc)
  faucet: { dripSol: 0.004, fallbackUsdcRaw: 25_000_000, perWalletPerDay: 1, perIpPerDay: 2, globalPerDay: 60 },
  practice: { everyH: 4, maxOpen: 2 },
} as const;
