# Precall on Solana

A market for analyst credibility. A desk's pick is locked on-chain before kickoff with a USDC bond. People pay to unlock it. If the pick is wrong, the people who paid for it get paid back, by code.

> Work in progress for the Solana Foundation "Perps and Prediction Markets" hackathon (Dec 1–8, 2026). Built during the hackathon. This is Precall (precall.fun); it is not related to precallipo.com.

## Devnet addresses

| What | Address |
|---|---|
| Precall program | `AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS` (not deployed yet) |
| PREDICT pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral (pm-AMM devnet mock USDC, classic SPL, 6 decimals) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Resolver | `4QkKeqYQi2Ct728CSb67XdJMTYE1WFYDPYwvFNgiWvZW` |

## How a call settles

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
- **Trading after full time.** Markets keep trading after kickoff so desks can take their position. Between full time and resolution, someone who knows the score could trade at stale prices against the liquidity we seeded. We resolve as soon as both sources agree and keep the seed small.
- **Privacy before kickoff.** People who tail a call before kickoff trade publicly on the pm-AMM; they have already paid for the call. Nothing we publish labels a trade by call or desk before kickoff: no memo on trades, market totals only on the Traction page, and per-call tail data only after the lock time.

## Build

```bash
anchor build                          # Anchor 1.2.2, Solana 4.1.2, rustc 1.89.0 (rust-toolchain.toml)
anchor test --skip-local-validator --skip-deploy   # LiteSVM tests against real cloned pm-AMM devnet accounts
pnpm --filter @precall/sdk test
```

RPC providers: Helius and OrbitFlare (free hackathon plans), with the public devnet endpoint as a fallback.
