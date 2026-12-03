// Funds the project's devnet keys: SOL (airdrop with backoff, then transfer from the
// richest project key) and pm-AMM mock USDC (devnet faucet, 1 claim per wallet per hour).
// Every action is appended to research/OPS_LOG.md. Devnet only.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { loadKey, type KeyName } from "./keys.ts";

const OPS_LOG = path.resolve(import.meta.dirname, "..", "research", "OPS_LOG.md");
const RPCS = (process.env.RPC_URLS ?? "https://api.devnet.solana.com").split(",").map((s) => s.trim()).filter(Boolean);
const MINT = new PublicKey(must("USDC_MINT"));
const FAUCET = process.env.PM_AMM_FAUCET_URL ?? "https://pm-amm-devnet.vercel.app/api/faucet";
if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("fund.ts is devnet-only");

// SOL target per key, in SOL. The upgrade authority pays for the program deploy.
const SOL_TARGET: Partial<Record<KeyName, number>> = {
  "upgrade-authority": 5,
  treasury: 3,
  resolver: 1.5,
  admin: 0.3,
  "desk-tactical": 0.3,
  "desk-contrarian": 0.3,
  relayer: 0.3,
  "demo-user": 0.3,
};
const USDC_KEYS: KeyName[] = ["treasury", "resolver", "desk-tactical", "desk-contrarian", "relayer", "demo-user"];

function must(k: string) {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
}

const explorer = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
function log(what: string, why: string, proof: string) {
  const row = `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | ${why} | ${proof} |\n`;
  fs.appendFileSync(OPS_LOG, row);
  console.log(row.trim());
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let rpcIndex = 0;
const conn = () => new Connection(RPCS[rpcIndex % RPCS.length]!, "confirmed");

async function solBalance(pk: PublicKey) {
  return (await conn().getBalance(pk)) / LAMPORTS_PER_SOL;
}

async function tryAirdrop(name: KeyName, pk: PublicKey, sol: number): Promise<boolean> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const c = conn();
      const sig = await c.requestAirdrop(pk, Math.round(sol * LAMPORTS_PER_SOL));
      const bh = await c.getLatestBlockhash();
      await c.confirmTransaction({ signature: sig, ...bh }, "confirmed");
      log(`Airdrop ${sol} SOL to ${name} ${pk.toBase58()}`, "devnet SOL for fees/rent", explorer(sig));
      return true;
    } catch (e) {
      const msg = (e as Error).message.slice(0, 120);
      console.log(`airdrop ${name} attempt ${attempt + 1} failed: ${msg}`);
      rpcIndex++;
      await sleep(2000 * 2 ** attempt);
    }
  }
  return false;
}

async function faucet(name: KeyName, pk: PublicKey) {
  const res = await fetch(FAUCET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: pk.toBase58() }),
  });
  const body = (await res.json().catch(() => ({}))) as { signature?: string; amount?: number; sol?: number; error?: string };
  if (res.ok && body.signature) {
    log(`pm-AMM faucet: ${body.amount} mUSDC + ${body.sol ?? 0} SOL to ${name} ${pk.toBase58()}`, "mock USDC for bonds/unlocks/seeding", explorer(body.signature));
  } else {
    console.log(`faucet ${name}: HTTP ${res.status} ${body.error ?? ""} retry-after=${res.headers.get("retry-after") ?? "-"}`);
  }
}

async function usdcBalance(pk: PublicKey) {
  const ata = getAssociatedTokenAddressSync(MINT, pk);
  try {
    const b = await conn().getTokenAccountBalance(ata);
    return Number(b.value.uiAmount ?? 0);
  } catch {
    return 0;
  }
}

async function main() {
  // 1) mUSDC first: the faucet may also drip SOL to low-balance wallets.
  for (const name of USDC_KEYS) {
    const pk = loadKey(name).publicKey;
    if ((await usdcBalance(pk)) < 100) await faucet(name, pk);
    await sleep(500);
  }
  // 2) SOL top-ups: airdrop, then move SOL from the richest project key.
  const short: [KeyName, PublicKey, number][] = [];
  for (const [name, target] of Object.entries(SOL_TARGET) as [KeyName, number][]) {
    const pk = loadKey(name).publicKey;
    const bal = await solBalance(pk);
    if (bal >= target) continue;
    const need = Math.min(target - bal, 5);
    const ok = await tryAirdrop(name, pk, Math.min(need, 2));
    if (!ok) short.push([name, pk, need]);
  }
  for (const [name, pk, need] of short) {
    const donors = await Promise.all(
      (Object.keys(SOL_TARGET) as KeyName[]).filter((n) => n !== name).map(async (n) => {
        const kp = loadKey(n);
        return { n, kp, spare: (await solBalance(kp.publicKey)) - (SOL_TARGET[n] ?? 0) };
      }),
    );
    const donor = donors.sort((a, b) => b.spare - a.spare)[0];
    if (!donor || donor.spare < need) {
      console.log(`BLOCKED: ${name} needs ${need.toFixed(2)} SOL; no project key has spare SOL`);
      continue;
    }
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: donor.kp.publicKey, toPubkey: pk, lamports: Math.round(need * LAMPORTS_PER_SOL) }));
    const sig = await sendAndConfirmTransaction(conn(), tx, [donor.kp]);
    log(`Transfer ${need.toFixed(2)} SOL ${donor.n} -> ${name}`, "airdrop failed; rebalance between project keys", explorer(sig));
  }
  // 3) Report.
  for (const name of Object.keys(SOL_TARGET) as KeyName[]) {
    const pk = loadKey(name).publicKey;
    console.log(`${name.padEnd(18)} ${pk.toBase58()}  SOL ${(await solBalance(pk)).toFixed(3)}  mUSDC ${await usdcBalance(pk)}`);
  }
}

await main();
