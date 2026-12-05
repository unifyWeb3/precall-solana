// "Get test funds" (devnet only): 1000 mUSDC from the pm-AMM devnet faucet plus a 0.03 SOL drip
// from the dedicated web-faucet key (WEB_FAUCET_SECRET, server-only; holds about 1 devnet SOL and
// is used for nothing else). SOL goes once per wallet per 24 h, only to wallets under 0.02 SOL.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
const DRIP = 0.03 * LAMPORTS_PER_SOL;
const MIN_HAVE = 0.02 * LAMPORTS_PER_SOL;
const DAY = 24 * 3600;
const recentIps = new Map<string, number>(); // best effort per instance

function faucetKey(): Keypair | null {
  const s = process.env.WEB_FAUCET_SECRET;
  if (!s) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s) as number[]));
}

async function droppedRecently(conn: Connection, wallet: PublicKey, from: PublicKey): Promise<boolean> {
  const sigs = await conn.getSignaturesForAddress(wallet, { limit: 25 }, "confirmed");
  const now = Math.floor(Date.now() / 1000);
  for (const s of sigs) {
    if (!s.blockTime || now - s.blockTime > DAY) continue;
    const tx = await conn.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const keys = tx?.transaction.message.getAccountKeys().staticAccountKeys ?? [];
    if (keys[0]?.equals(from)) return true;
  }
  return false;
}

export async function POST(req: Request) {
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(String(((await req.json()) as { wallet?: string }).wallet));
  } catch {
    return Response.json({ error: "bad wallet" }, { status: 400 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "?";
  const last = recentIps.get(ip) ?? 0;
  if (Date.now() - last < 20_000) return Response.json({ error: "one request every 20 s" }, { status: 429 });
  recentIps.set(ip, Date.now());
  const conn = connection();
  const out: { usdc?: { amount?: number; signature?: string; error?: string }; sol?: { amount?: number; signature?: string; skipped?: string } } = {};

  // mUSDC from the pm-AMM faucet (it rate-limits per wallet per hour itself).
  try {
    const r = await fetch(process.env.PM_AMM_FAUCET_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: wallet.toBase58() }), signal: AbortSignal.timeout(30_000) });
    const j = (await r.json().catch(() => ({}))) as { amount?: number; signature?: string; error?: string; message?: string };
    out.usdc = r.ok ? { amount: j.amount, signature: j.signature } : { error: j.error ?? j.message ?? `faucet HTTP ${r.status}` };
  } catch (e) {
    out.usdc = { error: (e as Error).message.slice(0, 120) };
  }

  // SOL drip for fees and account rent.
  const kp = faucetKey();
  if (!kp) out.sol = { skipped: "SOL drip not configured" };
  else {
    const have = await conn.getBalance(wallet, "confirmed");
    if (have >= MIN_HAVE) out.sol = { skipped: `wallet already has ${(have / LAMPORTS_PER_SOL).toFixed(3)} SOL` };
    else if (await droppedRecently(conn, wallet, kp.publicKey)) out.sol = { skipped: "already sent SOL to this wallet in the last 24 h" };
    else if ((await conn.getBalance(kp.publicKey, "confirmed")) < DRIP + 0.05 * LAMPORTS_PER_SOL) out.sol = { skipped: "site SOL faucet is empty; tell the team" };
    else {
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: kp.publicKey, blockhash, lastValidBlockHeight }).add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: wallet, lamports: DRIP }));
      tx.sign(kp);
      const sig = await conn.sendRawTransaction(tx.serialize());
      await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      out.sol = { amount: DRIP / LAMPORTS_PER_SOL, signature: sig };
    }
  }
  console.log(`faucet wallet=${wallet.toBase58()} usdc=${out.usdc?.signature ? "ok" : "no"} sol=${out.sol?.signature ? "ok" : "no"}`);
  return Response.json(out, { headers: { "cache-control": "no-store" } });
}
