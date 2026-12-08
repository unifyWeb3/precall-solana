// The product's size limits, shown on Home ("Small on purpose"). The faucet route uses the faucet
// values directly; apps/worker/test/caps.test.ts fails if the rest drift from the worker's constants
// (CALL_TERMS, FUNNEL, practice rounds). Raw amounts are 6-decimal test USDC.
export const CAPS = {
  stakeRaw: 20_000_000, // analyst stake per pick (worker CALL_TERMS.bondRaw)
  unlockRaw: 1_000_000, // unlock price (worker CALL_TERMS.unlockPriceRaw)
  payoutCapBps: 10_000, // extra paid to each unlocker on a wrong pick, as a share of the unlock price (Config)
  maxSeedPerLegUsdc: 400, // most house liquidity in one outcome (worker FUNNEL.maxSeedPerLegUsdc)
  // Faucet cap from balances read 2026-12-08 08:52Z, after the team's top-up: web-faucet 5.4697 SOL.
  // One run costs the faucet 0.004764 SOL (0.004005 drip + 0.000759 test USDC transfer, measured on
  // practice-wallet test runs). (5.4697 - 0.002 reserve) / 0.004764 = ~1,147 runs; over the 7.5 days to
  // Dec 15 21:00Z that is ~153/day: cap 150/day (~0.71 SOL/day). Refills from upgrade-authority only
  // start below 0.15 SOL. Test USDC: the treasury holds ~107,000 and the worker refills the faucet's.
  // The route also never promises more runs than the faucet's current balance covers.
  faucet: { dripSol: 0.004, runCostSol: 0.004764, fallbackUsdcRaw: 25_000_000, perWalletPerDay: 1, perIpPerDay: 2, globalPerDay: 150 },
  practice: { everyH: 4, maxOpen: 2 },
} as const;
