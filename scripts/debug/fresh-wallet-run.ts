// Fresh-wallet run of the visitor flow on a pick, with the web app's own transaction builders
// (apps/web/lib/tx.ts) and the live site's /api/pick:
//   new wallet -> SOL (0.03 from upgrade-authority) + test USDC (public pm-AMM faucet) -> unlock ->
//   sign the pick message -> POST <site>/api/pick -> quote by simulation -> back 5 USDC -> compare.
// The wallet is saved to keys/<name>.json and must be listed in HOUSE_WALLETS (own test activity).
//   cd apps/worker && npx tsx --env-file=../../.env ../../scripts/debug/fresh-wallet-run.ts <call> <name> [site]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { utils } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction, sendAndConfirmTransaction, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import { ALL_DESKS, PM_AMM_PROGRAM_ID, USDC_MINT, deskPda, pickMessage } from "../../apps/web/lib/config.ts";
import { tailIxs, unlockIxs } from "../../apps/web/lib/tx.ts";
import { signSimulateSend } from "../../apps/web/lib/send.ts";

const [callId, name, site = "https://precall-solana.vercel.app"] = process.argv.slice(2);
if (!callId || !name) throw new Error("usage: fresh-wallet-run.ts <call> <name> [site]");
const ROOT = path.resolve(import.meta.dirname, "../..");
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const ex = (s: string) => `https://solscan.io/tx/${s}?cluster=devnet`;
const keyFile = path.join(ROOT, "keys", `${name}.json`);
// REUSE=1: the persistent post-deploy check wallet (keys/check-wallet.json, listed in docs/OWN_WALLETS.md
// before every build) is loaded instead of a new one, so the deployed site always knows it is ours.
const REUSE = process.env.REUSE === "1";
if (!REUSE && fs.existsSync(keyFile)) throw new Error(`${keyFile} exists: a fresh run needs a new wallet`);
if (REUSE && !fs.existsSync(keyFile)) throw new Error(`${keyFile} missing: create it with scripts/debug/make-check-wallet.ts`);
const kp = REUSE ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyFile, "utf8")))) : Keypair.generate();
if (!REUSE) fs.writeFileSync(keyFile, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
const w = kp.publicKey;
console.log(`wallet ${w.toBase58()} (saved to keys/${name}.json)`);
const ua = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "keys/upgrade-authority.json"), "utf8"))));
const t0 = Date.now();
const step = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
// SOL the tester spends per step (fees + rent), in lamports; printed at the end as "sol-used".
const solLog: [string, number][] = [];
const solMark = async (what: string) => solLog.push([what, await conn.getBalance(kp.publicKey, "confirmed")]);

const solSig = await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: w, lamports: Math.round(Number(process.env.FUND_SOL ?? "0.03") * 1e9) })), [ua], { commitment: "confirmed" });
step(`${process.env.FUND_SOL ?? "0.03"} SOL from upgrade-authority ${ex(solSig)}`);
// 25 test USDC from our treasury (not the public pm-AMM faucet: its shared daily cap is for testers).
const treasury = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "keys/treasury.json"), "utf8"))));
const usdcSig = await sendAndConfirmTransaction(conn, new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, getAssociatedTokenAddressSync(USDC_MINT, w), w, USDC_MINT), createTransferInstruction(getAssociatedTokenAddressSync(USDC_MINT, treasury.publicKey), getAssociatedTokenAddressSync(USDC_MINT, w), treasury.publicKey, 25_000_000n)), [treasury], { commitment: "confirmed" });
step(`25 test USDC from the treasury ${ex(usdcSig)}`);
await solMark("funded");

// Tester transactions take the browser's path: the live site's /api/rpc proxy and the page's own
// signSimulateSend (simulate, sign, submit with preflight, confirm), with this keypair as the wallet.
const siteConn = new Connection(`${site}/api/rpc`, "confirmed");
const signTransaction = async <T extends Transaction>(tx: T) => {
  tx.partialSign(kp);
  return tx;
};
const send = async (ixs: TransactionInstruction[], what = "tx") => {
  const t = Date.now();
  const sig = await signSimulateSend({ connection: siteConn, payer: w, ixs, what, signTransaction, sendTransaction: async () => { throw new Error("unused"); } });
  console.log(`  (${what}: simulated, signed, sent and confirmed via ${site}/api/rpc in ${((Date.now() - t) / 1000).toFixed(1)} s)`);
  return sig;
};
const calls = (await (await fetch(`${site}/api/calls?all=1`)).json()) as { calls: { call: string; deskId: string; group: string }[] };
const c = calls.calls.find((x) => x.call === callId);
if (!c) throw new Error(`call ${callId} not listed by ${site}/api/calls?all=1`);
const desk = deskPda(ALL_DESKS.find((d) => d.id === c.deskId)!.authority);
try {
  step(`unlock ${ex(await send(await unlockIxs(conn, w, new PublicKey(callId), desk), "unlock"))}`);
} catch (e) {
  // A reused wallet may already hold this unlock; /api/pick below still proves the unlock exists on chain.
  if (!REUSE || !/already in use|0x0\b|"Custom":0\}/.test(String((e as Error).message) + JSON.stringify((e as { logs?: unknown }).logs ?? ""))) throw e;
  step("unlock: this wallet already unlocked this call (persistent check wallet); checking the pick instead");
}
await solMark("unlock");

const issuedAt = new Date().toISOString();
// ed25519 with node:crypto: PKCS#8 wrapper around the 32-byte seed (first half of the Solana secret key)
const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(kp.secretKey.subarray(0, 32))]);
const sig = crypto.sign(null, Buffer.from(pickMessage(callId, w.toBase58(), issuedAt)), crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" }));
const pr = await fetch(`${site}/api/pick`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call: callId, wallet: w.toBase58(), issuedAt, signature: utils.bytes.bs58.encode(sig) }) });
const pick = (await pr.json()) as { outcome?: number; outcomeName?: string; error?: string };
if (!pr.ok || pick.outcome === undefined) throw new Error(`pick: HTTP ${pr.status} ${pick.error}`);
step(`pick from ${site}/api/pick: ${pick.outcomeName} (outcome ${pick.outcome})`);

const pm = PmAmmClient.readOnly(conn, PM_AMM_PROGRAM_ID, USDC_MINT);
const g = (await pm.accounts.groupMarket.fetch(new PublicKey(c.group))) as unknown as { legs: PublicKey[] };
const leg = g.legs[pick.outcome]!;
const yesAta = getAssociatedTokenAddressSync(pm.yesMint(leg), w);
const ixs = await tailIxs(conn, w, leg, 5_000_000);
const { blockhash } = await conn.getLatestBlockhash("confirmed");
const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: w, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
const sim = await conn.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [yesAta.toBase58()] } });
if (sim.value.err) throw new Error(`simulation: ${JSON.stringify(sim.value.err)}`);
const quoted = Number(Buffer.from(sim.value.accounts![0]!.data[0], "base64").readBigUInt64LE(64)) / 1e6;
step(`quote (simulated, as the order ticket does): 5 USDC -> ${quoted.toFixed(4)} shares`);
step(`back 5 USDC ${ex(await send(ixs, "back"))}`);
await solMark("back");
const got = Number((await conn.getTokenAccountBalance(yesAta)).value.amount) / 1e6;
step(`holding ${got.toFixed(4)} shares; quote vs actual ${(got - quoted).toFixed(6)}`);
for (let i = 1; i < solLog.length; i++) console.log(`sol-used ${solLog[i]![0]}: ${solLog[i - 1]![1] - solLog[i]![1]} lamports`);
console.log(`sol-used total: ${solLog[0]![1] - solLog[solLog.length - 1]![1]} lamports`);
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s (chain + API time; a person adds wallet prompts)`);
process.exit(0);
