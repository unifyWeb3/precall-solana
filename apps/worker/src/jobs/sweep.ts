// Faucet sweep: claim the pm-AMM devnet faucet (1000 mUSDC per wallet per hour) for every project
// wallet in ./keys, then move anything above each wallet's floor to the treasury. Project wallets
// only (KEY_NAMES); every transaction goes to research/OPS_LOG.md. Devnet only.
import fs from "node:fs";
import path from "node:path";
import { PublicKey, Transaction, type Connection } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import fs2 from "node:fs";
import { KEY_NAMES, keyPath, loadKey, type KeyName } from "../../../../scripts/keys.ts";

const OPS_LOG = path.resolve(import.meta.dirname, "../../../../research/OPS_LOG.md");
const U = 1_000_000;
// mUSDC each wallet keeps (desks keep everything: bonds).
const FLOOR: Partial<Record<KeyName, number>> = { "desk-sharp": Infinity, "desk-volume": Infinity, "desk-test-a": Infinity, "desk-test-b": Infinity, relayer: 200, "demo-user": 100, "demo-user-2": 100 };
const SKIP: KeyName[] = ["precall-program", "treasury"];

export async function sweep(opts: { connection: Connection; mint: PublicKey; faucetUrl: string; beforeSend?: () => void; say?: (s: string) => void }): Promise<{ claimed: number; swept: number; treasury: number }> {
  if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("sweep is devnet only");
  const { connection: c, mint } = opts;
  const say = opts.say ?? console.log;
  const treasury = loadKey("treasury");
  const ata = (o: PublicKey) => getAssociatedTokenAddressSync(mint, o);
  const bal = async (o: PublicKey) => ((await c.getAccountInfo(ata(o))) ? BigInt((await c.getTokenAccountBalance(ata(o))).value.amount) : 0n);
  const ops = (what: string, sig: string) => {
    fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | treasury top-up for market liquidity (faucet sweep) | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
    say(`${what}: ${sig}`);
  };
  let claimed = 0, swept = 0;
  // Only the project keys present on this machine (the VPS carries only the worker's keys).
  for (const k of [...KEY_NAMES.filter((k) => !SKIP.includes(k) && fs2.existsSync(keyPath(k))), "treasury" as KeyName]) {
    const pk = loadKey(k).publicKey;
    const res = await fetch(opts.faucetUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: pk.toBase58() }) });
    const body = (await res.json().catch(() => ({}))) as { signature?: string; amount?: number; error?: string };
    if (res.ok && body.signature) {
      claimed += body.amount ?? 0;
      ops(`pm-AMM faucet: ${body.amount} mUSDC to ${k}`, body.signature);
    } else say(`${k}: faucet ${res.status} ${JSON.stringify(body).slice(0, 100)}`);
    if (k === "treasury") continue;
    const floor = FLOOR[k] ?? 0;
    if (floor === Infinity) continue;
    const b = await bal(pk);
    const excess = b - BigInt(floor * U);
    if (excess <= 0n) continue;
    if ((await c.getBalance(pk)) < 10_000) {
      say(`${k}: no SOL for fees, left ${b}`);
      continue;
    }
    opts.beforeSend?.();
    const owner = loadKey(k);
    const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(owner.publicKey, ata(treasury.publicKey), treasury.publicKey, mint), createTransferInstruction(ata(pk), ata(treasury.publicKey), pk, excess));
    const sig = await c.sendTransaction(tx, [owner]);
    await c.confirmTransaction(sig, "confirmed");
    swept += Number(excess) / U;
    ops(`sweep ${Number(excess) / U} mUSDC ${k} -> treasury`, sig);
  }
  return { claimed, swept, treasury: Number(await bal(treasury.publicKey)) / U };
}
