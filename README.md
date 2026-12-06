# Precall on Solana

A market for analyst credibility. A desk's pick is locked on-chain before kickoff with a USDC bond. People pay to unlock it. If the pick is wrong, the people who paid for it get paid back, by code.

> Work in progress for the Solana Foundation "Perps and Prediction Markets" hackathon (Dec 1–8, 2026). Built during the hackathon. This is Precall (precall.fun); it is not related to precallipo.com.
>
> **Council rebuilt for Solana during Dec 1–8.** The earlier Arc build's code was lost. The five roles (tactical, stats, squad, context, skeptic) and the four gates carry over as concepts; every threshold below was set fresh from this week's data.

## Devnet addresses

| What | Address |
|---|---|
| Precall program | `AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS` (upgradeable; ProgramData `DZ7d7mw8ThaPiDYZCWJGJ1mX5dx1QXvFrLvW8s6S5RC8`) |
| Config | `AMwwSvo8rvCAvwgbMTnkm9KRZzqy4GNKYidecCDBLjYs` |
| Insurance vault | `4deaGS7MDmZTZegGNbvFyegsacotsTHiia6gzxNj9kQ7` |
| Desk "Sharp" | `AqPNkV6nL3epPF79kWe1pNCpYeTJqmJouSjnRGSHpWXz` (authority `76jZP4WfZPF6Y1Wt1o1Azr84b2q3Gf1qmEZATkTnofgE`) |
| Desk "Volume" | `45Lf8tkVHfKt4QC2VxGKNUqNRy2WsgG1faDMkjBcRYNC` (authority `5jten1eo4C5dULzyn8p4jNaaaZNPx9YsSScUhULRQYmq`) |
| Treasury (only LP) | `9p3pD33FaUZ4tPEeaZ5TjS2wFJQbx8EXmA67wYKKYpkN` |
| PREDICT pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral (pm-AMM devnet mock USDC, classic SPL, 6 decimals) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Resolver | `4QkKeqYQi2Ct728CSb67XdJMTYE1WFYDPYwvFNgiWvZW` |

## How a call settles

0. **Market.** The resolver key opens a 3-outcome pm-AMM group (home / draw / away) for the match, ending 2h30 after kickoff. pm-AMM forces group legs to open at 33/33/33, so each leg is created with the smallest deposit pm-AMM allows (0.001 USDC). The treasury then swaps each leg to its fair price, and only then deposits real liquidity; pm-AMM keeps the current price on later deposits. Fair prices come from de-vigged bookmaker 1X2 odds (DraftKings via ESPN), never from the council, because the council's edge is measured against them. The treasury is the only liquidity provider.
1. **Commit.** The desk publishes `sha256(call || outcome || salt || reasoning_sha256)` and a bond on a 3-outcome pm-AMM market (home / draw / away).
2. **Unlock.** Before kickoff, anyone pays the unlock price into the call's vault and sees the full call.
3. **Lock.** At kickoff, unlocks close. The desk's own pm-AMM position is only bought after kickoff, because an earlier trade would reveal the pick on-chain.
4. **Withdraw, then reveal.** At kickoff + 15 min the treasury withdraws all of its liquidity (pm-AMM has no pause), and the market shows "trading closed". The worker reveals only after it reads back from chain that the treasury holds no LP shares on any leg, so the pick is never public while our liquidity still trades (target: kickoff + 15–20 min). The program checks the reveal against the commitment. The on-chain reveal deadline is lock + 24 h (config `reveal_window_secs`).
5. **Resolve.** After full time, the resolver key resolves the pm-AMM market (see trust model).
6. **Settle.** After a settlement delay, anyone can settle:
   - **Win:** the desk gets its bond back plus the unlock revenue.
   - **Loss or no reveal:** half the bond goes to the insurance vault immediately. Each unlocker gets their unlock payment back plus a share of the rest, capped at what they paid. Anything left over also goes to the insurance vault.
   - **Cancelled match:** the desk gets its bond back and every unlocker gets their payment back.

User-facing rule: *Lose, and you get your unlock back plus up to the same again. Half the desk's bond is forfeited no matter what.*

## Trust model

- **Resolution is a trusted key, not an oracle.** No on-chain soccer result oracle exists on devnet. A dedicated resolver key resolves each pm-AMM market only when at least two of three result sources (ESPN, LiveScore, football-data.org) agree on the final score; with fewer than two agreeing it does not resolve and raises an alert. Every source URL and response hash is stored with the resolution, and a resolver memo tx puts the agreeing sources and hashes on chain. Resolution is followed by a settlement delay before any money moves.
- **A desk can never resolve its own market.** `init_desk` refuses the resolver key, and `publish_call` refuses any pm-AMM market whose resolution authority is not the configured resolver.
- **Unlocks are permissionless, so a desk can self-unlock.** The program rejects the desk's own key as payer or beneficiary, but nothing can stop a desk from unlocking its own call from other wallets it controls, hoping to claw back its bond on a loss.
- **The design guarantees a losing desk forfeits at least half its bond, no matter what.** On a loss, `penalty_bps` of the bond goes straight to a config-owned insurance vault that has no withdraw instruction. The program refuses any `penalty_bps` below 5000, so the admin cannot weaken this. The rest is split among unlockers with each share capped at 1x their unlock payment, and the remainder also goes to insurance. Tested with a desk unlocking its own losing call from 5 wallets (`sybil_self_unlock_recovers_at_most_bond_minus_penalty`).
- **The pm-AMM program is upgradeable.** Precall reads its market accounts directly and fails closed (`PmAmmLayoutChanged`) if the discriminator or account size change.
- **Trading closes 15 minutes after kickoff.** Markets end 2h30 after kickoff, so depth around kickoff stays healthy for tails and desk positions (pm-AMM depth is `L0·√(time left)`). Right after desk positions land, at kickoff + 15 min, the worker withdraws all treasury liquidity. A full withdraw sets the market's `l_zero` to 0, and every later swap fails with `InsufficientLiquidity`, so nobody who knows the score can trade against our money. pm-AMM has no pause instruction, so withdrawal is the only off switch. After that, holders of outcome tokens keep them until settlement (winning tokens redeem 1 USDC each), and the app shows "Trading closed for this market". Remaining risk: `deposit_liquidity` is permissionless, so a third party could re-seed a closed market; any trade against that is with them, not us.
- **Seed size.** Each leg gets enough treasury liquidity that a 10 mUSDC tail moves its price at most 5 points at kickoff: about 120–400 mUSDC per leg, computed from pm-AMM's depth formula and a live devnet leg (`apps/worker/src/sources/liquidity.ts`). The treasury pulls it back at kickoff + 15 min.
- **Equal-price launch window.** Between a leg's creation and its repricing (a few transactions), the leg trades at 33% against 0.001 USDC of liquidity only.
- **Privacy before kickoff.** People who tail a call before kickoff trade publicly on the pm-AMM; they have already paid for the call. Nothing we publish labels a trade by call or desk before kickoff: no memo on trades, market totals only on the Traction page, and per-call tail data only after the lock time.

## Reveal secrets and their backups

A desk can only reveal with the salt and reasoning it committed to; losing them forfeits half the bond (NoReveal). So each secret is kept in three places, and the two backups hold ciphertext only:

| Copy | Where | Why |
|---|---|---|
| Plaintext | worker's private cache (gitignored, mode 600) | what the crank reveals from |
| Ciphertext | `RevealBackup` account per call, PDA `["backup", call]` in the Precall program | survives losing the machine; account data stays readable with `getAccountInfo` while rent is paid (devnet RPCs do not reliably keep old transaction history). `close_backup` returns the rent once the call is settled or closed. Only the desk that owns the call can create or write it |
| Ciphertext | a JSON file per call outside the repository | survives a devnet reset |

- Encryption: libsodium `secretbox` (XSalsa20-Poly1305) with `REVEAL_BACKUP_KEY` (32 random bytes, in `.env`, never committed). A fresh random 24-byte nonce for every message, stored next to the ciphertext.
- Every plaintext is padded to the same 8,192 bytes before encryption, so the ciphertext length (8,208 bytes) says nothing about the outcome or how long the reasoning is. A payload that does not fit stops the publish.
- The backup is written, read back from chain and decrypted **before** `publish_call` is sent.
- `tsx scripts/restore-reveals.ts` rebuilds the local store (on-chain accounts first, then the JSON copies) and accepts a secret only if it reproduces the call's on-chain commitment. The reveal crank does the same automatically if a local secret is missing.
- Watchdog: every worker tick writes any unrevealed call within 2 h of its reveal deadline into `research/STATUS.md` as CRITICAL.

## Two desks: Sharp and Volume

One desk is selective, one is prolific, and the Brier scores on the Desks page show which is right. Both run the same council output and the same timing, liquidity and evidence gates; only the confidence minimums differ (`apps/worker/src/council/gates.config.ts`).

| | Sharp | Volume | Why Volume differs |
|---|---|---|---|
| Edge over the de-vigged market price | ≥ 6 points | ≥ 3 points | half the median bookmaker margin (5.6%): tests whether smaller edges are real instead of assuming they are noise |
| Council confidence floor | 40% | 35% | just above the 1/3 base rate of a 3-way market, so Volume can call underdogs and draws Sharp never touches |
| Confidence ceiling | 90% | 90% | overconfidence is rejected for both |
| Evidence | full gate | full gate | Volume still needs the full packet, 3 of 4 roles agreeing and no unanswered skeptic veto |

Before any model call, a code-only funnel checks every fixture in the window: timing, bookmaker odds, the required evidence fields, and whether a leg the desk could call can be seeded inside the per-leg cap (`apps/worker/src/funnel.ts`). Only fixtures that pass reach the council.

## Council model

Council rebuilt for Solana during Dec 1–8. Five roles (tactical, stats, squad, context, skeptic), one model for all five, no fallback model. Provider: NVIDIA's hosted API (OpenAI-compatible, `https://integrate.api.nvidia.com/v1`), behind one interface (`apps/worker/src/council/llm.ts`). Every reply is validated with Zod; a malformed reply is retried once and a second failure counts as no vote. Roles run one after another, and each role's output is cached so a rerun never pays twice. Model ID: **`nvidia/nemotron-3-ultra-550b-a55b`** (JSON-schema structured output), recorded in every stored council run.

Chosen on 2026-12-04 by running the full five-role council with each candidate on the same 3 fixtures (Chelsea v Liverpool, Leverkusen v Gladbach, Athletic v Real Madrid), ranked by: valid vote JSON on the first try, then reasoning quality, then latency.

| Model | Valid on first try | Median s/call | Notes |
|---|---|---|---|
| nvidia/nemotron-3-ultra-550b-a55b | 15/15 | 37 | citations all valid; 2 abstain votes |
| moonshotai/kimi-k3.1-pro | 13/15 (the 2 misses were a dropped connection and an NVIDIA 503, not bad JSON) | 151 | slightly more market-aware reasoning; 7 abstain votes; one skeptic call took 722 s |
| mistralai/mistral-large-4-1t-a52b | 1/5 (screening stopped) | 216 (only completed call) | 4 of 5 calls hit the 300 s timeout |

## Council gates (desk Sharp)

All four must pass before a call is published (`apps/worker/src/council/gates.config.ts`; data in `research/evidence/gate-analysis.json`: 58 fixtures Dec 3–8, all with ESPN summaries and DraftKings 1X2 odds).

| Gate | Threshold | Why |
|---|---|---|
| Timing | commit ≥ 45 min before kickoff | buyers need time to unlock and tail before unlocks close |
| Timing | commit ≤ 24 h before kickoff | a market opened 24 h out keeps 31% of its depth at kickoff (22% at 48 h) |
| Timing | odds snapshot ≤ 3 h old; evidence ≤ 6 h old | prices and team news move |
| Liquidity | a 10 mUSDC tail moves the called leg ≤ 5 points at kickoff | below the median bookmaker margin (5.6%) |
| Liquidity | leg prices sum to 100% ± 3 points | tighter than the smallest bookmaker margin seen (4.5%) |
| Evidence | bookmaker odds, last-five form for both teams and standings are required | present for 58/58 fixtures, so a gap means a broken feed |
| Evidence | lineups optional | 0/58 fixtures had lineups 3 days out |
| Evidence | ≥ 2 providers; ≥ 1 citation per vote; ≥ 4 distinct citations; ≥ 3 of 4 non-skeptic roles agree; skeptic can veto | no call rests on one feed, one stat or one voice |
| Confidence | council probability beats the fair price by ≥ 6 points | more than the median bookmaker margin (5.6%) |
| Confidence | between 40% and 90% | 40% ≈ weakest favourite seen (p10 39.7%); 90% is above the strongest (82.6%) |

## Test market E2E (backup, not a real match)

`scripts/e2e.ts` runs the full lifecycle on a devnet market named "PRECALL TEST MARKET (not a real match)", with two test-only desks so test calls never enter the Sharp or Volume records. It covers a Win, a Loss (unlockers refunded plus a capped share) and an unlock paid by the relayer. Any recording of it is labelled "test market".

## Build

```bash
anchor build                          # Anchor 1.2.2, Solana 4.1.2, rustc 1.89.0 (rust-toolchain.toml)
anchor test --skip-local-validator --skip-deploy   # LiteSVM tests against real cloned pm-AMM devnet accounts
pnpm --filter @precall/sdk test
```

RPC providers: Helius and OrbitFlare (free hackathon plans), with the public devnet endpoint as a fallback.
