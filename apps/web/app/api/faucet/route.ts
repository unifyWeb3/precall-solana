// "Get test funds" (devnet only): 1000 mUSDC from the pm-AMM devnet faucet plus a SOL drip from
// the dedicated web-faucet key (WEB_FAUCET_SECRET, server-only, used for nothing else).
//
// Drain limits (user rule, 2026-12-06), all enforced from chain so they hold across serverless
// instances and restarts. Every drip carries a memo "precall-faucet w=<wallet> ip=<hmac>", where
// <hmac> is a keyed hash of the caller's IP (the raw IP is never stored or logged). Before sending,
// the route reads the faucet wallet's recent signatures (their memos come back with them) and refuses:
//   - a wallet that already got SOL in the last 24 h          (PER_WALLET_PER_DAY = 1)
//   - an IP that already got SOL PER_IP_PER_DAY times in 24 h  (2)
//   - when the faucet already sent GLOBAL_PER_DAY drips in 24 h (lib/caps.ts: set from the balances),
//     or its balance no longer covers one more run (RUN_COST); the worker refills it to 0.5 when below 0.15.
//     Both answer { empty: true }, which the site shows as "The faucet is empty today..."
//   - a wallet that already holds >= MIN_HAVE SOL (= one drip: enough for a full run)
// The worker only tops the faucet up to 0.5 SOL; the team may fund it by hand above that (5.47 SOL on
// Dec 8). A total failure of these checks loses at most its balance, in devnet SOL.
import crypto from "node:crypto";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { connection } from "@/lib/server/chain";
import { USDC_MINT } from "@/lib/config";

import { CAPS } from "@/lib/caps";

export const dynamic = "force-dynamic";
// One full run (unlock + back + claim) measured on fresh wallets 2026-12-07: 0.00214 SOL spent + a claim
// fee + the 0.00089 SOL a wallet must keep to stay rent-exempt = 0.00304; +30% margin = 0.00395.
// A wallet funded with exactly 0.004 completed unlock and back (fresh-run-3, OPS_LOG).
const DRIP_SOL = CAPS.faucet.dripSol;
const DRIP = Math.round(DRIP_SOL * LAMPORTS_PER_SOL);
const MIN_HAVE = DRIP;
const PER_WALLET_PER_DAY = CAPS.faucet.perWalletPerDay;
const PER_IP_PER_DAY = CAPS.faucet.perIpPerDay;
const GLOBAL_PER_DAY = CAPS.faucet.globalPerDay;
const RUN_COST = Math.round(CAPS.faucet.runCostSol * LAMPORTS_PER_SOL); // drip + test USDC transfer, measured
const RESERVE = Math.round(0.002 * LAMPORTS_PER_SOL); // keep the faucet wallet itself able to pay fees
const DAY = 24 * 3600;
// Fallback when the public pm-AMM faucet refuses (it has a shared daily cap): 25 test USDC from the
// site faucet wallet (1 unlock + several backs), same per-wallet / per-IP / daily limits, its own memo.
// The worker refills the wallet's test USDC from the treasury.
const FALLBACK_USDC = BigInt(CAPS.faucet.fallbackUsdcRaw);
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const burst = new Map<string, number>(); // per instance: one request per IP every 20 s

function faucetKey(): Keypair | null {
  const s = process.env.WEB_FAUCET_SECRET;
  if (!s) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s) as number[]));
}
const ipTag = (ip: string, secret: string) => crypto.createHmac("sha256", crypto.createHash("sha256").update(`faucet-ip|${secret}`).digest()).update(ip).digest("hex").slice(0, 16);

/** Recent drips from the faucet wallet's own signature list (memos included, no extra fetches). */
async function recentDrips(from: PublicKey, kind: "sol" | "usdc" = "sol"): Promise<{ wallet: string; ip: string }[]> {
  const now = Math.floor(Date.now() / 1000);
  const sigs = await connection().getSignaturesForAddress(from, { limit: 200 }, "confirmed");
  const out: { wallet: string; ip: string }[] = [];
  for (const s of sigs) {
    if (s.err || !s.memo || !s.blockTime || now - s.blockTime > DAY) continue;
    const m = (kind === "sol" ? /precall-faucet w=(\w+) ip=(\w+)/ : /precall-faucet-usdc w=(\w+) ip=(\w+)/).exec(s.memo);
    if (m) out.push({ wallet: m[1]!, ip: m[2]! });
  }
  return out;
}

export async function POST(req: Request) {
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(String(((await req.json()) as { wallet?: string }).wallet));
  } catch {
    return Response.json({ error: "bad wallet" }, { status: 400 });
  }
  // Only a real wallet: an on-curve address that is either new or a plain system-owned account
  // (never a program, PDA or token account).
  if (!PublicKey.isOnCurve(wallet.toBytes())) return Response.json({ error: "not a wallet address" }, { status: 400 });
  const info = await connection().getAccountInfo(wallet, "confirmed");
  if (info && (info.executable || !info.owner.equals(SystemProgram.programId))) return Response.json({ error: "not a wallet address" }, { status: 400 });
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (Date.now() - (burst.get(ip) ?? 0) < 20_000) return Response.json({ error: "one request every 20 s" }, { status: 429, headers: { "cache-control": "no-store" } });
  burst.set(ip, Date.now());
  const conn = connection();
  const w = wallet.toBase58();
  const out: { usdc?: { amount?: number; signature?: string; error?: string }; sol?: { amount?: number; signature?: string; skipped?: string }; empty?: boolean } = {};

  // mUSDC from the pm-AMM faucet (it applies its own per-wallet limit).
  try {
    const r = await fetch(process.env.PM_AMM_FAUCET_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: w }), signal: AbortSignal.timeout(30_000) });
    const j = (await r.json().catch(() => ({}))) as { amount?: number; signature?: string; error?: string; message?: string };
    out.usdc = r.ok ? { amount: j.amount, signature: j.signature } : { error: j.error ?? j.message ?? `faucet HTTP ${r.status}` };
  } catch (e) {
    out.usdc = { error: (e as Error).message.slice(0, 120) };
  }

  const kp = faucetKey();
  if (out.usdc?.error && kp) out.usdc = await fallbackUsdc(kp, wallet, ipTag(ip, process.env.WEB_FAUCET_SECRET!), out.usdc.error);

  // SOL drip for fees and account rent.
  if (!kp) out.sol = { skipped: "SOL drip not configured" };
  else {
    const tag = ipTag(ip, process.env.WEB_FAUCET_SECRET!);
    const [have, faucetBal, drips] = await Promise.all([conn.getBalance(wallet, "confirmed"), conn.getBalance(kp.publicKey, "confirmed"), recentDrips(kp.publicKey)]);
    if (have >= MIN_HAVE) out.sol = { skipped: `wallet already has ${(have / LAMPORTS_PER_SOL).toFixed(3)} SOL` };
    else if (drips.filter((d) => d.wallet === w).length >= PER_WALLET_PER_DAY) out.sol = { skipped: "this wallet already got test SOL in the last 24 h" };
    else if (drips.filter((d) => d.ip === tag).length >= PER_IP_PER_DAY) out.sol = { skipped: `this network already got test SOL ${PER_IP_PER_DAY} times in the last 24 h` };
    else if (drips.length >= GLOBAL_PER_DAY || faucetBal < RUN_COST + RESERVE) {
      out.sol = { skipped: drips.length >= GLOBAL_PER_DAY ? "daily faucet budget used" : "faucet balance below one run" };
      out.empty = true;
    }
    else {
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: kp.publicKey, blockhash, lastValidBlockHeight }).add(
        SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: wallet, lamports: DRIP }),
        new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(`precall-faucet w=${w} ip=${tag}`) }),
      );
      tx.sign(kp);
      try {
        const sig = await conn.sendRawTransaction(tx.serialize());
        const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
        out.sol = res.value.err ? { skipped: `SOL transfer failed: ${JSON.stringify(res.value.err)}` } : { amount: DRIP / LAMPORTS_PER_SOL, signature: sig };
      } catch (e) {
        out.sol = { skipped: `SOL transfer failed: ${(e as Error).message.split("\n")[0]!.slice(0, 120)}` };
      }
    }
  }
  if (out.usdc?.error && /budget is used up|test USDC is empty/.test(out.usdc.error)) out.empty = true;
  console.log(`faucet wallet=${w}${out.empty ? " EMPTY" : ""} usdc=${out.usdc?.signature ? "ok" : "no"} sol=${out.sol?.signature ? "ok" : (out.sol?.skipped ?? "no")}`);
  return Response.json(out, { headers: { "cache-control": "no-store" } });
}

/** Test USDC from the site faucet wallet when the public faucet refuses. Limits read from chain memos. */
async function fallbackUsdc(kp: Keypair, wallet: PublicKey, tag: string, why: string): Promise<{ amount?: number; signature?: string; error?: string }> {
  const conn = connection();
  const w = wallet.toBase58();
  const from = getAssociatedTokenAddressSync(USDC_MINT, kp.publicKey);
  const to = getAssociatedTokenAddressSync(USDC_MINT, wallet);
  try {
    const [mine, theirs, drips] = await Promise.all([conn.getTokenAccountBalance(from, "confirmed").catch(() => null), conn.getTokenAccountBalance(to, "confirmed").catch(() => null), recentDrips(kp.publicKey, "usdc")]);
    if (theirs && BigInt(theirs.value.amount) >= FALLBACK_USDC) return { error: `public faucet: ${why}; wallet already has ${theirs.value.uiAmountString} test USDC` };
    if (drips.filter((d) => d.wallet === w).length >= PER_WALLET_PER_DAY) return { error: `public faucet: ${why}; this wallet already got test USDC from the site in the last 24 h` };
    if (drips.filter((d) => d.ip === tag).length >= PER_IP_PER_DAY) return { error: `public faucet: ${why}; this network already got test USDC ${PER_IP_PER_DAY} times in the last 24 h` };
    if (drips.length >= GLOBAL_PER_DAY) return { error: `public faucet: ${why}; the site's daily test USDC budget is used up` };
    if (!mine || BigInt(mine.value.amount) < FALLBACK_USDC) return { error: `public faucet: ${why}; the site's test USDC is empty, tell the team` };
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: kp.publicKey, blockhash, lastValidBlockHeight }).add(
      createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, to, wallet, USDC_MINT),
      createTransferInstruction(from, to, kp.publicKey, FALLBACK_USDC),
      new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(`precall-faucet-usdc w=${w} ip=${tag}`) }),
    );
    tx.sign(kp);
    const sig = await conn.sendRawTransaction(tx.serialize());
    const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    return res.value.err ? { error: `test USDC transfer failed: ${JSON.stringify(res.value.err)}` } : { amount: Number(FALLBACK_USDC) / 1e6, signature: sig };
  } catch (e) {
    return { error: `public faucet: ${why}; site fallback failed: ${(e as Error).message.split("\n")[0]!.slice(0, 100)}` };
  }
}
