# Security and trust

Precall runs on Solana devnet with test tokens only. This page says plainly what the chain enforces
and what you have to trust us for. Addresses are in [docs/ADDRESSES.md](docs/ADDRESSES.md); each
fact marked with a claim id is re-derived from chain by `scripts/verify-claims.ts`
([docs/CLAIMS.md](docs/CLAIMS.md)).

## Reporting a problem

Open a GitHub issue without exploit details and ask for a private contact, or use GitHub's private
vulnerability reporting on this repository if it is enabled.

## Enforced by the program

- **A pick cannot change after it is published.** Only its hash is on chain before kickoff, and
  `reveal` rejects anything that does not hash to it. Anyone can check a call with
  `npx tsx scripts/verify-call.ts <call>` (`lazio.commitment`).
- **A wrong analyst loses at least half the stake** (`config.penaltyBps`). Unlockers are paid from it
  first, capped per unlocker (`config.payoutCapBps`, `payout.split`); the rest goes to the
  forfeited-stake vault.
- **Nobody can withdraw the forfeited-stake vault with the current program.** It is owned by the
  Config PDA and no instruction signs for that PDA (`vault.owner`, `code.signers`).
- **An analyst cannot resolve its own market.** The resolver key cannot be a desk, and a call can
  only be published on a market whose resolution authority is the configured resolver.
- **pm-AMM accounts are checked.** If pm-AMM's account layout changes, Precall stops with
  `PmAmmLayoutChanged` instead of reading the wrong bytes.

## Trust in us

- **Upgrade authority.** The Precall program is upgradeable by our key
  (`program.upgradeAuthority`). An upgrade could change any rule above, including adding a way to
  move the vault. Before any mainnet use: a multisig upgrade authority, or revoking it.
- **Resolver.** Results are posted by our resolver key, not an oracle. The worker posts a result
  only when at least two of three result sources agree, and records each source's response hash in
  a memo on chain. You trust that key to follow that rule.
- **Pick secrecy before kickoff.** Our web server holds `WEB_VIEW_KEY`, which decrypts every
  unpublished pick so it can show it to wallets that unlocked. The worker machine holds the
  plaintext and `REVEAL_BACKUP_KEY`. Anyone who controls either can read picks early.
- **Desk positions.** Desks do not trade their own picks today. The program cannot stop a desk key
  from trading on pm-AMM, so "a desk's own position only after kickoff" would be a worker rule.
- **The worker runs on a laptop.** Closing trading at kickoff + 15 minutes, revealing, resolving and
  settling all wait for it. When it was asleep on Dec 6, trading on Lazio v Atalanta stayed open
  for hours after the close was due, and one wallet traded during the match (`lazio.incident`). A
  missed reveal counts against the analyst like a wrong pick, so unlockers are paid as on a loss.
  On Dec 8 a laptop restart stopped it again overnight and a practice round stayed open for hours
  past its close.
  Mainnet would need always-on, redundant infrastructure.

## Site protections

- Wallet transactions are simulated before the wallet is asked to sign, then sent through our own
  devnet RPC proxy.
- `/api/rpc` accepts a fixed list of methods, only transactions that call our program, pm-AMM or
  Solana's standard programs, and `getProgramAccounts` only on our program with filters. It
  rate-limits per IP.
- `/api/pick` needs a fresh signature from the wallet and an Unlock account on chain.
- A build check fails the deploy if a server-only secret name or value reaches browser code.
- Security headers: CSP, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, a strict
  referrer policy.
- Keys live only in `.env` and `keys/`, both gitignored since the first commit.
