// Funds the project's devnet keys.
// - SOL: the public devnet RPC faucet is closed (HTTP 410, 2026-12-03), so SOL is moved from
//   the upgrade authority (funded by hand via faucet.solana.com), keeping a reserve for upgrades.
//   An airdrop is still tried first in case an RPC in RPC_URLS serves one.
// - mUSDC: the pm-AMM devnet faucet (1000 per wallet per hour).
// Every action is appended to research/OPS_LOG.md. Devnet only.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { loadKey, type KeyName } from "./keys.ts";
import { withRpc } from "./rpc.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("fund.ts is devnet-only");
const OPS_LOG = path.resolve(import.meta.dirname, "..", "research", "OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const FAUCET = process.env.PM_AMM_FAUCET_URL ?? "https://pm-amm-devnet.vercel.app/api/faucet";

/** The donor keeps this much: a program upgrade needs a full-size buffer (~2.94 SOL) temporarily. */
const DONOR: KeyName = "upgrade-authority";
const DONOR_RESERVE_SOL = 3.2;
// Target SOL per key. The resolver pays rent for pm-AMM groups and leg markets.
const SOL_TARGET: Partial<Record<KeyName, number>> = {
  resolver: 1.2,
  treasury: 0.5,
  "desk-sharp": 0.2,
  "desk-volume": 0.2,
  admin: 0.1,
  relayer: 0.1,
  "demo-user": 0.1,
};
const USDC_KEYS: KeyName[] = ["treasury", "resolver", "desk-sharp", "desk-volume", "relayer", "demo-user"];

const explorer = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
function log(what: string, why: string, proof: string) {
  const row = `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | ${why} | ${proof} |\n`;
  fs.appendFileSync(OPS_LOG, row);
  console.log(row.trim());
}

const sol = async (pk: PublicKey) => (await withRpc((c) => c.getBalance(pk))) / LAMPORTS_PER_SOL;
async function usdc(pk: PublicKey) {
  const ata = getAssociatedTokenAddressSync(MINT, pk);
  try {
    const b = await withRpc((c) => c.getTokenAccountBalance(ata));
    return Number(b.value.uiAmount ?? 0);
  } catch {
    return 0;
  }
}

let faucetClosed = false;
async function tryAirdrop(name: KeyName, pk: PublicKey, amount: number) {
  if (faucetClosed) return false;
  try {
    const sig = await withRpc((c) => c.requestAirdrop(pk, Math.round(amount * LAMPORTS_PER_SOL)), 3);
    await withRpc(async (c) => c.confirmTransaction({ signature: sig, ...(await c.getLatestBlockhash()) }, "confirmed"));
    log(`Airdrop ${amount} SOL to ${name} ${pk.toBase58()}`, "devnet SOL for fees/rent", explorer(sig));
    return true;
  } catch (e) {
    if (/410|faucet is closed/i.test(String((e as Error).message))) faucetClosed = true;
    return false;
  }
}

async function faucetUsdc(name: KeyName, pk: PublicKey) {
  const res = await fetch(FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: pk.toBase58() }) });
  const body = (await res.json().catch(() => ({}))) as { signature?: string; amount?: number; error?: string };
  if (res.ok && body.signature) log(`pm-AMM faucet: ${body.amount} mUSDC to ${name} ${pk.toBase58()}`, "mock USDC", explorer(body.signature));
  else console.log(`faucet ${name}: HTTP ${res.status} ${(body.error ?? "").slice(0, 100)}`);
}

async function main() {
  for (const name of USDC_KEYS) {
    const pk = loadKey(name).publicKey;
    if ((await usdc(pk)) < 100) await faucetUsdc(name, pk);
  }
  const donor = loadKey(DONOR);
  for (const [name, target] of Object.entries(SOL_TARGET) as [KeyName, number][]) {
    const pk = loadKey(name).publicKey;
    const need = target - (await sol(pk));
    if (need <= 0.001) continue;
    if (await tryAirdrop(name, pk, need)) continue;
    const spare = (await sol(donor.publicKey)) - DONOR_RESERVE_SOL;
    if (spare < need) {
      console.log(`BLOCKED: ${name} needs ${need.toFixed(3)} SOL; ${DONOR} spare is ${spare.toFixed(3)}`);
      continue;
    }
    const lamports = Math.round(need * LAMPORTS_PER_SOL);
    const sig = await withRpc((c) =>
      sendAndConfirmTransaction(c, new Transaction().add(SystemProgram.transfer({ fromPubkey: donor.publicKey, toPubkey: pk, lamports })), [donor]),
    );
    log(`Transfer ${need.toFixed(3)} SOL ${DONOR} -> ${name} ${pk.toBase58()}`, "devnet RPC faucet closed (410); rebalance from the hand-funded key", explorer(sig));
  }
  for (const name of [DONOR, ...Object.keys(SOL_TARGET)] as KeyName[]) {
    const pk = loadKey(name).publicKey;
    console.log(`${name.padEnd(18)} ${pk.toBase58()}  SOL ${(await sol(pk)).toFixed(3)}  mUSDC ${await usdc(pk)}`);
  }
}

await main();
process.exit(0); // the RPC websocket would otherwise keep node alive
