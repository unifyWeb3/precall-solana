// Web view copies (WEB_VIEW_KEY) for every open call of our desks, including calls published
// before the view copy existed (backfill). Idempotent: a call that already has a view account is
// skipped. Also the desk SOL top-up the view rent needs (user rule, 2026-12-05).
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, SystemProgram, Transaction, type Connection } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { deskPda, viewPda } from "../../../../packages/sdk/src/pda.ts";
import { loadKey, type KeyName } from "../../../../scripts/keys.ts";
import { writeViewCopy } from "../reveal/backup.ts";
import { secretFor } from "../reveal/restore.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export async function backfillViews(opts: { connection: Connection; deskKeys: KeyName[]; beforeSend: () => void; tx: (what: string, sig: string) => void }): Promise<{ backfilled: string[]; skipped: string[] }> {
  const { connection } = opts;
  const reader: Any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
  const backfilled: string[] = [];
  const skipped: string[] = [];
  for (const key of opts.deskKeys) {
    const kp = loadKey(key);
    for (const c of await reader.account.call.all([{ memcmp: { offset: 8, bytes: deskPda(kp.publicKey).toBase58() } }])) {
      if (Object.keys(c.account.result)[0] !== "none") continue; // settled: view no longer needed
      if (await connection.getAccountInfo(viewPda(c.publicKey))) continue;
      const s = await secretFor(connection, c.publicKey);
      if (!s) {
        skipped.push(`${c.publicKey.toBase58().slice(0, 8)}: no secret`);
        continue;
      }
      opts.beforeSend();
      await writeViewCopy({ connection, desk: kp, group: c.account.marketGroup, payload: s.payload, log: (w, sig) => opts.tx(`${key}: ${w} (backfill)`, sig) });
      backfilled.push(c.publicKey.toBase58());
    }
  }
  return { backfilled, skipped };
}

/** Desk below LOW gets topped up to TARGET from upgrade-authority, which never goes below FLOOR. */
export const DESK_SOL = { low: 1.1e9, target: 1.5e9, upgradeAuthorityFloor: 1e9 };
export async function topUpDesks(opts: { connection: Connection; deskKeys: KeyName[]; beforeSend: () => void; tx: (what: string, sig: string) => void; critical: (key: string, msg: string) => Promise<void> }): Promise<string[]> {
  const { connection } = opts;
  const ua = loadKey("upgrade-authority");
  const out: string[] = [];
  for (const key of opts.deskKeys) {
    const pk = loadKey(key).publicKey;
    const bal = await connection.getBalance(pk, "confirmed");
    if (bal >= DESK_SOL.low) continue;
    const need = DESK_SOL.target - bal;
    const uaBal = await connection.getBalance(ua.publicKey, "confirmed");
    if (uaBal - need - 10_000 < DESK_SOL.upgradeAuthorityFloor) {
      await opts.critical(`sol:${key}`, `${key} has ${(bal / 1e9).toFixed(3)} SOL and upgrade-authority ${(uaBal / 1e9).toFixed(3)} SOL: a top-up would take upgrade-authority below 1 SOL. Not topping up; send devnet SOL to ${ua.publicKey.toBase58()}.`);
      out.push(`${key}: CRITICAL no top-up (upgrade-authority low)`);
      continue;
    }
    opts.beforeSend();
    const sig = await connection.sendTransaction(new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: pk, lamports: need })), [ua]);
    await connection.confirmTransaction(sig, "confirmed");
    opts.tx(`top up ${key} ${(need / 1e9).toFixed(3)} SOL from upgrade-authority (had ${(bal / 1e9).toFixed(3)}; reveal backup + view rent)`, sig);
    out.push(`${key}: +${(need / 1e9).toFixed(3)} SOL`);
  }
  return out;
}

/** Web faucet SOL is capped (user rule, 2026-12-06): refilled to CAP from upgrade-authority only when
 *  below LOW, so a drain of the site faucet loses at most CAP; upgrade-authority never below 1 SOL. */
export const FAUCET_SOL = { low: 0.15e9, cap: 0.5e9 };
export async function topUpWebFaucet(opts: { connection: Connection; beforeSend: () => void; tx: (what: string, sig: string) => void; critical: (key: string, msg: string) => Promise<void> }): Promise<string> {
  const { connection } = opts;
  const pk = loadKey("web-faucet").publicKey;
  const bal = await connection.getBalance(pk, "confirmed");
  if (bal >= FAUCET_SOL.low) return `web-faucet ${(bal / 1e9).toFixed(3)} SOL (cap ${FAUCET_SOL.cap / 1e9})`;
  const ua = loadKey("upgrade-authority");
  const need = FAUCET_SOL.cap - bal;
  const uaBal = await connection.getBalance(ua.publicKey, "confirmed");
  if (uaBal - need - 10_000 < DESK_SOL.upgradeAuthorityFloor) {
    await opts.critical("sol:web-faucet", `web-faucet has ${(bal / 1e9).toFixed(3)} SOL and upgrade-authority ${(uaBal / 1e9).toFixed(3)} SOL: refilling would take upgrade-authority below 1 SOL. Send devnet SOL to ${ua.publicKey.toBase58()}.`);
    return "CRITICAL web-faucet low, upgrade-authority too low to refill";
  }
  opts.beforeSend();
  const sig = await connection.sendTransaction(new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: pk, lamports: need })), [ua]);
  await connection.confirmTransaction(sig, "confirmed");
  opts.tx(`refill web-faucet ${(need / 1e9).toFixed(3)} SOL from upgrade-authority to the ${FAUCET_SOL.cap / 1e9} SOL cap (had ${(bal / 1e9).toFixed(3)})`, sig);
  return `web-faucet +${(need / 1e9).toFixed(3)} SOL`;
}

export { PublicKey };

/** Web-faucet test USDC (fallback when the public pm-AMM faucet is capped): refill from the treasury
 *  to the cap only when below `low`. The route sends at most 60 x 25 = 1500 a day. */
export const FAUCET_USDC = { low: 500_000_000n, cap: 1_500_000_000n };
export async function topUpWebFaucetUsdc(opts: { connection: Connection; mint: PublicKey; beforeSend: () => void; tx: (what: string, sig: string) => void }): Promise<string> {
  const { connection, mint } = opts;
  const pk = loadKey("web-faucet").publicKey;
  const ata = getAssociatedTokenAddressSync(mint, pk);
  const bal = (await connection.getAccountInfo(ata)) ? BigInt((await connection.getTokenAccountBalance(ata, "confirmed")).value.amount) : 0n;
  if (bal >= FAUCET_USDC.low) return `web-faucet ${Number(bal) / 1e6} test USDC`;
  const treasury = loadKey("treasury");
  const need = FAUCET_USDC.cap - bal;
  opts.beforeSend();
  const sig = await connection.sendTransaction(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata, pk, mint), createTransferInstruction(getAssociatedTokenAddressSync(mint, treasury.publicKey), ata, treasury.publicKey, need)), [treasury]);
  await connection.confirmTransaction(sig, "confirmed");
  opts.tx(`refill web-faucet ${Number(need) / 1e6} test USDC from treasury (fallback for the capped public faucet)`, sig);
  return `web-faucet +${Number(need) / 1e6} test USDC`;
}
