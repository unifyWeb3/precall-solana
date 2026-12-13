<div align="center">

# Precall on Solana

[![CI](https://github.com/unifyWeb3/precall-solana/actions/workflows/ci.yml/badge.svg)](https://github.com/unifyWeb3/precall-solana/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-black)](LICENSE)
![network](https://img.shields.io/badge/network-Solana%20devnet-8a5a14)

### The analyst pays first. **The program pays you back.**

**[ Demo video ↗ ](https://youtu.be/I0M2dnXcgQQ)** · **[ Live app ↗ ](https://precall-solana.vercel.app)** · **[ Proof ↗ ](https://precall-solana.vercel.app/proof)** · **[ Check it in 2 minutes ↗ ](#for-judges-check-it-in-2-minutes)**

</div>

---

- [Demo video](#demo-video)
- [For judges: check it in 2 minutes](#for-judges-check-it-in-2-minutes)
- [Judging criteria](#judging-criteria)
- [Devnet addresses](#devnet-addresses)
- [How a call settles](#how-a-call-settles)
- [Trust model](#trust-model)
- [What's real vs simplified](#whats-real-vs-simplified)
- [Known limitations](#known-limitations)
- [Repository layout](#repository-layout)
- [How to run](#how-to-run)

A market for analyst credibility. A desk's pick is locked on-chain before kickoff with a USDC bond. People pay to unlock it. If the pick is wrong, the people who paid for it get paid back, by code.

- **Live app (Solana devnet, test USDC):** https://precall-solana.vercel.app
- **Precall program:** `AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS` ([Solscan](https://solscan.io/account/AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS?cluster=devnet))
- **Markets:** PREDICT pm-AMM `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, one 3-outcome group (home / draw / away) per match
- **Source:** https://github.com/unifyWeb3/precall-solana (MIT licence)
- **Public API (preview only, never the pick):** `GET /api/v1/calls`, `GET /api/v1/calls/:id`
- **Paid corpus API for agents (Solana x402, devnet):** `GET /api/v1/corpus` — 0.01 mock USDC per fetch for revealed/settled calls only (never an unrevealed pick); unpaid calls get an x402 `402` challenge
- **System status:** https://precall-solana.vercel.app/status (worker heartbeat read from chain, next deadlines)
- **Docs:** [Architecture](docs/ARCHITECTURE.md) · [Security and trust](SECURITY.md) · [Addresses](docs/ADDRESSES.md) · [Claims, re-derived from chain by `scripts/verify-claims.ts`](docs/CLAIMS.md)

> Built during the hackathon. First commit: 2026-12-03.
>
> **Council built during Dec 1–8.** Five roles (tactical, stats, squad, context, skeptic) and four gates; every threshold below was set from this week's data.

## Demo video

On YouTube: <https://youtu.be/I0M2dnXcgQQ> ("introducing precall: perps and prediction markets track"). The film shows a practice round (labelled "not a real match") being unlocked and its pm-AMM order ticket, then the real Lazio v Atalanta loss on /proof and its refund claim on Solana Explorer, the Verify button, the trust model and the traction page, all on devnet with test USDC.

## For judges: check it in 2 minutes

| Do this | You see |
|---|---|
| Open the [live app](https://precall-solana.vercel.app) and press **Try a practice pick** | A practice round (random result from a devnet block hash, labelled "not a real match") with a live pm-AMM price board, the analyst's stake and a countdown. One is always open |
| **Connect wallet → Solflare**, set to devnet, then **Get test funds** | Test USDC and a little devnet SOL from the site's faucet (one request per wallet a day). Test money only |
| **Unlock pick · 1 USDC** | The pick and the analyst's edge over the market appear; your unlock is on chain |
| **Back** the pick | A pm-AMM swap, quoted by simulating the exact transaction first; the toast links to Solscan |
| Open [/proof](https://precall-solana.vercel.app/proof) | The Dec 6 incident first, then Lazio v Atalanta: a real pick that lost, the forfeited stake and each unlocker's refund claim, every step linked to its transaction |
| On the [Lazio pick](https://precall-solana.vercel.app/call/VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY), open **Under the hood → Verify this call** | "Match": the revealed pick hashes to the commitment published before kickoff, rebuilt from public transactions |
| Open [/traction](https://precall-solana.vercel.app/traction) | Confirmed outside wallets, outside wallets not linked to us, and our own wallets, counted separately; ours never count |
| `curl https://precall-solana.vercel.app/api/health` | `ok`, the worker's last on-chain heartbeat age and the deployed commit |
| `pnpm install && pnpm check:live` (no keys or `.env` needed) | One PASS line per live check: programs, upgrade authority, vault owner, site health, public API, verify, RPC proxy. `--save` writes the run to [evidence/](evidence) |
| `pnpm claims:verify` | Every number in these docs re-derived from chain ([docs/CLAIMS.md](docs/CLAIMS.md)); exits 1 on drift |

Technical walkthrough (added Dec 8, after submissions closed): https://youtu.be/ZZicSl54KCM

## Judging criteria

The main track asks: "could this be a real product that people will actually use?", looking for "a real user and problem, a working end-to-end demo, a reason it belongs on Solana, and quality of execution."

| Criterion (quoted) | Where we meet it |
|---|---|
| "a real user and problem" | Soccer fans pay tipsters on Telegram and tip sites, get nothing back when a tip is wrong, and have no record of who was right. Precall refunds an unlocker from the analyst's stake when the pick loses, by program rule |
| "a working end-to-end demo" | Practice rounds run all day: unlock, back, settle and claim on devnet with Solflare and the site's test-funds faucet. A real pick settled as a loss and its unlockers claimed refunds ([/proof](https://precall-solana.vercel.app/proof)). After every deploy a fresh wallet runs unlock and back on the live site, and our test wallet claims every settled practice round |
| "a reason it belongs on Solana" | A 1 USDC unlock needs fees of a fraction of a cent. Each pick is publish, unlock, reveal and settle plus market swaps, confirming within seconds around kickoff. USDC is native, and our program reads pm-AMM's accounts directly to settle |
| "quality of execution" | Anchor program tested in CI against the binary deployed on devnet (`tests.program` in [CLAIMS.md](docs/CLAIMS.md)); claims re-derived from chain; a read-only live checker; a locked-down RPC proxy and verify endpoint; failures disclosed, not hidden ([SECURITY.md](SECURITY.md)) |

## Devnet addresses

| What | Address |
|---|---|
| Precall program | `AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS` (upgradeable; ProgramData `DZ7d7mw8ThaPiDYZCWJGJ1mX5dx1QXvFrLvW8s6S5RC8`) |
| Config | `AMwwSvo8rvCAvwgbMTnkm9KRZzqy4GNKYidecCDBLjYs` |
| Forfeited-stake vault (`insurance_vault` in the code) | `4deaGS7MDmZTZegGNbvFyegsacotsTHiia6gzxNj9kQ7` |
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
   - **Loss or no reveal:** the desk forfeits at least half its bond (`penalty_bps` = 5000). Each unlocker gets their unlock payment back plus an equal share of the rest of the bond, capped at the unlock price (`payout_cap_bps` = 10000). Everything not paid to unlockers goes to the forfeited-stake vault. With a 20 USDC bond and 1 USDC unlock, each of up to 10 unlockers gets 1 + 1 USDC; past 10 the share shrinks and the vault keeps exactly half (`loss_split_live_config_n_1_2_3_10_20`). Lazio v Atalanta settled with 2 unlockers: 4 USDC paid out, 18 USDC to the vault (settle tx `3Uj2jiP4…`).
   - **Cancelled match:** the desk gets its bond back and every unlocker gets their payment back.

User-facing rule: *If the pick is wrong, you get your unlock back plus up to the same again. The desk loses at least half its bond no matter who unlocked.*

## Trust model

- **Resolution is a trusted key, not an oracle.** No on-chain soccer result oracle exists on devnet. A dedicated resolver key resolves each pm-AMM market only when at least two of three result sources (ESPN, LiveScore, football-data.org) agree on the final score; with fewer than two agreeing it does not resolve and raises an alert. Every source URL and response hash is stored with the resolution, and a resolver memo tx puts the agreeing sources and hashes on chain. Resolution is followed by a settlement delay before any money moves.
- **A desk can never resolve its own market.** `init_desk` refuses the resolver key, and `publish_call` refuses any pm-AMM market whose resolution authority is not the configured resolver.
- **Unlocks are permissionless, so a desk can self-unlock.** The program rejects the desk's own key as payer or beneficiary, but nothing can stop a desk from unlocking its own call from other wallets it controls, hoping to claw back its bond on a loss.
- **The design guarantees a losing desk forfeits at least half its bond, no matter what.** On a loss, at least `penalty_bps` of the bond goes to the forfeited-stake vault, a token account owned by the config PDA. No instruction in the current program signs for the config PDA, so nothing can withdraw from the vault, including us. The program refuses any `penalty_bps` below 5000, so the admin cannot weaken this. The rest is split among unlockers with each share capped at 1x their unlock payment, and the remainder also goes to the vault. Tested with a desk unlocking its own losing call from 5 wallets (`sybil_self_unlock_recovers_at_most_bond_minus_penalty`).
- **The Precall program is upgradeable by our key today.** Its upgrade authority is `AM3HyswRdhBUi2tZzBdEkqK3NL41HNSDFG9Sa3BMFJmC` (read from the ProgramData account), so we could deploy new code, including code that moves the vault. Planned before any mainnet use: a multisig upgrade authority, or revoking it.
- **The pm-AMM program is upgradeable.** Precall reads its market accounts directly and fails closed (`PmAmmLayoutChanged`) if the discriminator or account size change.
- **Trading closes 15 minutes after kickoff.** Markets end 2h30 after kickoff, so depth around kickoff stays healthy for tails (pm-AMM depth is `L0·√(time left)`). At kickoff + 15 min the worker withdraws all treasury liquidity. (The program keeps a post-kickoff window for desks to take their own position; the worker does not place desk positions yet.) A full withdraw sets the market's `l_zero` to 0, and every later swap fails with `InsufficientLiquidity`, so nobody who knows the score can trade against our money. pm-AMM has no pause instruction, so withdrawal is the only off switch. After that, holders of outcome tokens keep them until settlement (winning tokens redeem 1 USDC each), and the app shows "Trading closed for this market". Remaining risk: `deposit_liquidity` is permissionless, so a third party could re-seed a closed market; any trade against that is with them, not us.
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

### Who can read a pick before it is public

- **Our web server can.** To show an unlocker the pick before kickoff, the worker writes a third copy of each secret, encrypted with `WEB_VIEW_KEY`, to an on-chain view account; the site's server holds that key and decrypts the copy for a wallet that proves (by signature) that it unlocked. So the operator of the site can read every unpublished pick. The key is server-only and a build check fails if it reaches browser code, but this is trust in us, not cryptography.
- **The worker machine can.** It keeps the plaintext and `REVEAL_BACKUP_KEY`.
- **Desk positions are a worker rule, not a chain rule.** Desks don't trade their own picks today. The Precall program cannot stop a desk key from trading on pm-AMM at any time, so "a desk's own position only after kickoff" would be enforced by our worker, not on chain.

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

Council built during Dec 1–8. Five roles (tactical, stats, squad, context, skeptic), one model for all five, no fallback model. Provider: NVIDIA's hosted API (OpenAI-compatible, `https://integrate.api.nvidia.com/v1`), behind one interface (`apps/worker/src/council/llm.ts`). Every reply is validated with Zod; a malformed reply is retried once and a second failure counts as no vote. Roles run one after another, and each role's output is cached so a rerun never pays twice. Model ID: **`nvidia/nemotron-3-ultra-550b-a55b`** (JSON-schema structured output), recorded in every stored council run.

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

## What's real vs simplified

| Part | Real | Simplified, and why |
|---|---|---|
| Commit-reveal and stake | The Anchor program stores the pick's hash and the 20 USDC stake before kickoff and checks the reveal against the hash | — |
| Refunds on a wrong pick | Paid by the program from the stake; the Lazio v Atalanta loss was claimed on chain | One real call has settled; the record is short |
| Markets | Real PREDICT pm-AMM groups on devnet, three legs per match, swaps quoted by simulating the exact transaction | House liquidity is ours; trading closes when our worker withdraws it |
| Results | 2 of 3 sources (ESPN, LiveScore, football-data.org), response hashes in an on-chain memo | Entered by one resolver key: a trusted party with an audit trail, not an oracle |
| Money | pm-AMM's devnet mock USDC | Devnet only; no mainnet, no audit |
| Who can read a pick early | Only unlockers, after a signed request | Our web server holds the view key that decrypts picks before kickoff |
| Program upgrades | Upgrade authority is public (`AM3H…JmC`) | Upgradeable by our key today; multisig or revoke before mainnet |
| Worker | Closes trading, reveals, resolves and settles; posts an on-chain heartbeat (see /status) | Runs on one laptop; twice it left trading open late |
| Practice rounds | Real program and pm-AMM transactions on devnet | Result from a public devnet block hash, labelled "not a real match", counted separately |

## Known limitations

- **Devnet only, mock USDC.** Every amount is pm-AMM's devnet mock USDC; nothing here has been deployed to mainnet.
- **No audit.** The program has not been audited by anyone outside this project.
- **Trusted resolver, 2 of 3 sources.** Results are entered by one resolver key after at least two of ESPN, LiveScore and football-data.org agree. That is a trusted party with an audit trail (source URLs, response hashes, an on-chain memo), not a decentralised oracle. If two sources were wrong in the same way, the resolution would be wrong.
- **Closing trading depends on a laptop worker.** pm-AMM has no pause, so trading stops only when our worker withdraws the house liquidity 15 minutes after kickoff. If the worker is offline, the market keeps trading during the match. This happened on Lazio v Atalanta (Dec 6): the laptop was asleep, the withdraw due at 14:15 UTC ran at 18:24 UTC, and one wallet bought all three outcomes for 2 test USDC each around minute 26 (net about +1.7 test USDC from our liquidity after the 2-2 draw). On devnet this costs nothing real: the liquidity is free test USDC from the pm-AMM faucet. On mainnet it would be real money, so the withdraw must run from redundant, always-on infrastructure, or markets must be created to stop trading on chain at kickoff + 15 min without a worker.
- **Self-unlocks.** A desk can unlock its own call from other wallets; the 50% forfeit floor bounds what that recovers, but it is not prevented.
- **Small sample.** One real call has settled so far (Lazio v Atalanta, a Loss). The desks' record is too short to mean anything yet.

## Repository layout

| Path | What is in it |
|---|---|
| `programs/precall/` | the Anchor program: config, desks, publish, unlock, reveal, settle, claims; unit and LiteSVM tests |
| `apps/worker/` | the worker: AI council, publishing, market seeding and withdrawal, reveal, results, settlement, heartbeat |
| `apps/web/` | the Next.js app: picks, unlock and back, /proof, /traction, /status, the public API and faucet |
| `packages/sdk/` | shared TypeScript client for the program and pm-AMM |
| `scripts/` | deploy, live checks (`check:live`), claims (`claims:write`, `claims:verify`), traction report, debug tools |
| `docs/` | architecture, addresses, claims re-derived from chain, our own wallets |
| `evidence/` | saved live-check results and council records |

## How to run

Requirements: Node 22+, pnpm, and for the program Anchor 1.2.2 / Solana 4.1.2 / Rust 1.89.0.

```bash
pnpm install
cp .env.example .env       # fill RPC_URLS (any devnet RPC), the rest are the devnet values above
pnpm keys                  # creates the project's keypairs in ./keys (gitignored)
pnpm fund && pnpm run init # devnet SOL + config/desks (only for a fresh deployment of your own)

# web app (reads chain only; picks are served after a wallet signature)
pnpm --filter @precall/web dev

# worker: withdraw at kickoff + 15 min, reveal, resolve (2 of 3 sources), settle, claim; one tick a minute
pnpm worker:loop
pnpm heartbeat:check       # is the worker alive?
```

The web app works without the worker for browsing, unlocking and backing a pick. Closing trading, revealing,
results and payouts need the worker.

## Build

```bash
anchor build                          # Anchor 1.2.2, Solana 4.1.2, rustc 1.89.0 (rust-toolchain.toml)
anchor test --skip-local-validator --skip-deploy   # LiteSVM tests against real cloned pm-AMM devnet accounts
pnpm --filter @precall/sdk test
pnpm --filter @precall/worker test
pnpm --filter @precall/web test       # /api/pick and /api/rpc route rules
```

CI (`.github/workflows/ci.yml`) runs the program's unit and LiteSVM tests against the binary that is
live on devnet (`scripts/ci/fetch-program.mjs` pulls it from the ProgramData account; it is byte-identical
to a local `anchor build` of this tree as of 2026-12-07), then typecheck, the SDK, worker and web tests,
and `next build`.

RPC providers: Helius (free hackathon plan), with the public devnet endpoint as a fallback.
