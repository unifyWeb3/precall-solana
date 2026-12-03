# Precall on Solana

A market for analyst credibility. A desk's pick is locked on-chain before kickoff with a USDC bond. People pay to unlock it. If the pick is wrong, the people who paid for it get paid back, by code.

> Work in progress for the Solana Foundation "Perps and Prediction Markets" hackathon (Dec 1–8, 2026). Built during the hackathon. This is Precall (precall.fun); it is not related to precallipo.com.
>
> **Council rebuilt for Solana during Dec 1–8.** The earlier Arc build's code was lost. The five roles (tactical, stats, squad, context, skeptic) and the four gates carry over as concepts; every threshold below was set fresh from this week's data.

## Devnet addresses

| What | Address |
|---|---|
| Precall program | `AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS` (not deployed yet) |
| PREDICT pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral (pm-AMM devnet mock USDC, classic SPL, 6 decimals) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Resolver | `4QkKeqYQi2Ct728CSb67XdJMTYE1WFYDPYwvFNgiWvZW` |

## How a call settles

0. **Market.** The resolver key opens a 3-outcome pm-AMM group (home / draw / away) for the match, ending 2h30 after kickoff. pm-AMM forces group legs to open at 33/33/33, so each leg is created with the smallest deposit pm-AMM allows (0.001 USDC). The treasury then swaps each leg to its fair price, and only then deposits real liquidity; pm-AMM keeps the current price on later deposits. Fair prices come from de-vigged bookmaker 1X2 odds (DraftKings via ESPN), never from the council, because the council's edge is measured against them. The treasury is the only liquidity provider.
1. **Commit.** The desk publishes `sha256(call || outcome || salt || reasoning_sha256)` and a bond on a 3-outcome pm-AMM market (home / draw / away).
2. **Unlock.** Before kickoff, anyone pays the unlock price into the call's vault and sees the full call.
3. **Lock.** At kickoff, unlocks close. The desk's own pm-AMM position is only bought after kickoff, because an earlier trade would reveal the pick on-chain.
4. **Resolve.** After full time, the resolver key resolves the pm-AMM market (see trust model).
5. **Reveal.** The desk reveals; the program checks it against the commitment.
6. **Settle.** After a settlement delay, anyone can settle:
   - **Win:** the desk gets its bond back plus the unlock revenue.
   - **Loss or no reveal:** half the bond goes to the insurance vault immediately. Each unlocker gets their unlock payment back plus a share of the rest, capped at what they paid. Anything left over also goes to the insurance vault.
   - **Cancelled match:** the desk gets its bond back and every unlocker gets their payment back.

User-facing rule: *Lose, and you get your unlock back plus up to the same again. Half the desk's bond is forfeited no matter what.*

## Trust model

- **Resolution is a trusted key, not an oracle.** No on-chain soccer result oracle exists on devnet. A dedicated resolver key resolves each pm-AMM market after checking two independent result sources; if they disagree, it does not resolve. Resolution is followed by a settlement delay before any money moves.
- **A desk can never resolve its own market.** `init_desk` refuses the resolver key, and `publish_call` refuses any pm-AMM market whose resolution authority is not the configured resolver.
- **Unlocks are permissionless, so a desk can self-unlock.** The program rejects the desk's own key as payer or beneficiary, but nothing can stop a desk from unlocking its own call from other wallets it controls, hoping to claw back its bond on a loss.
- **The design guarantees a losing desk forfeits at least half its bond, no matter what.** On a loss, `penalty_bps` of the bond goes straight to a config-owned insurance vault that has no withdraw instruction. The program refuses any `penalty_bps` below 5000, so the admin cannot weaken this. The rest is split among unlockers with each share capped at 1x their unlock payment, and the remainder also goes to insurance. Tested with a desk unlocking its own losing call from 5 wallets (`sybil_self_unlock_recovers_at_most_bond_minus_penalty`).
- **The pm-AMM program is upgradeable.** Precall reads its market accounts directly and fails closed (`PmAmmLayoutChanged`) if the discriminator or account size change.
- **Trading closes 15 minutes after kickoff.** Markets end 2h30 after kickoff, so depth around kickoff stays healthy for tails and desk positions (pm-AMM depth is `L0·√(time left)`). Right after desk positions land, at kickoff + 15 min, the worker withdraws all treasury liquidity. A full withdraw sets the market's `l_zero` to 0, and every later swap fails with `InsufficientLiquidity`, so nobody who knows the score can trade against our money. pm-AMM has no pause instruction, so withdrawal is the only off switch. After that, holders of outcome tokens keep them until settlement (winning tokens redeem 1 USDC each), and the app shows "Trading closed for this market". Remaining risk: `deposit_liquidity` is permissionless, so a third party could re-seed a closed market; any trade against that is with them, not us.
- **Equal-price launch window.** Between a leg's creation and its repricing (a few transactions), the leg trades at 33% against 0.001 USDC of liquidity only.
- **Privacy before kickoff.** People who tail a call before kickoff trade publicly on the pm-AMM; they have already paid for the call. Nothing we publish labels a trade by call or desk before kickoff: no memo on trades, market totals only on the Traction page, and per-call tail data only after the lock time.

## Council gates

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

## Build

```bash
anchor build                          # Anchor 1.2.2, Solana 4.1.2, rustc 1.89.0 (rust-toolchain.toml)
anchor test --skip-local-validator --skip-deploy   # LiteSVM tests against real cloned pm-AMM devnet accounts
pnpm --filter @precall/sdk test
```

RPC providers: Helius and OrbitFlare (free hackathon plans), with the public devnet endpoint as a fallback.
