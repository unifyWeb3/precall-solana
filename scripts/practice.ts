// PRACTICE pick (user rule, 2026-12-06): one open "Practice (not a real match)" pick on a test
// market for 10 days, so anyone can run unlock and back with free test money at any time, with the
// laptop worker offline. Never a real match; every page labels it and counts it separately.
//
//   tsx scripts/practice.ts setup    market + pick from desk-test-a (the practice analyst), lock in 10 days
//   tsx scripts/practice.ts status   on-chain state of every practice pick
//
// What works without the worker: unlock (the program), seeing the pick (encrypted view copy written
// here; the web decrypts it for a verified unlocker), backing (pm-AMM liquidity seeded here).
// What needs the worker: closing trading at lock + 15 min (generic withdraw of treasury liquidity:
// the market ends at lock + 2h30, so the fallback kickoff = end - 2h30 = lock). Settlement needs the
// resolver key; practice markets are left out of the result registry (file prefix "practice-"), so
// no result source is ever asked about them. At the end of the 10 days the pick is closed by hand.
// Every transaction goes to research/OPS_LOG.md.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { callPda, computeCommitment, configPda, deskPda, newSalt, reasoningHash, recordPda, vaultPda, type Outcome } from "../packages/sdk/src/index.ts";
import { launchFairGroup, readLegPrices } from "../packages/sdk/src/pmAmmOps.ts";
import { backupRevealSecret, writeViewCopy } from "../apps/worker/src/reveal/backup.ts";
import { saveLocal, type RevealPayload } from "../apps/worker/src/reveal/secrets.ts";
import { loadKey } from "./keys.ts";
import { conn } from "./rpc.ts";
import { Lease } from "../apps/worker/src/runtime/lease.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const ROOT = path.resolve(import.meta.dirname, "..");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT!);
const U = 1_000_000;
const BOND = 20 * U;
const UNLOCK = 1 * U;
const DAYS = 10;
const POST_LOCK_SECS = 2.5 * 3600; // same as real markets (kickoff + 2h30)
const LABEL = "Practice (not a real match)";
const TARGETS: [number, number, number] = [0.45, 0.28, 0.27];
const PICK: Outcome = 0; // Home
const CONFIDENCE_BPS = 5000;
const DESK_KEY = "desk-test-a" as const;

const connection = conn();
const ex = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const now = () => Math.floor(Date.now() / 1000);
const log = (what: string, sig: string) => {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | PRACTICE (not a real match): ${what} | practice pick for visitors and judges (10 days) | ${ex(sig)} |\n`);
  console.log(`${what}: ${ex(sig)}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const program = (kp: Keypair): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" }));
const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(MINT, owner);
const tokenBal = async (owner: PublicKey) => ((await connection.getAccountInfo(ata(owner))) ? BigInt((await connection.getTokenAccountBalance(ata(owner))).value.amount) : 0n);
async function sendTx(ixs: Parameters<Transaction["add"]>, signer: Keypair) {
  const sig = await connection.sendTransaction(new Transaction().add(...ixs), [signer]);
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}
const fixed = (str: string, n: number) => Array.from(Buffer.concat([Buffer.from(str, "utf8").subarray(0, n), Buffer.alloc(n)]).subarray(0, n));

async function setup() {
  const ua = loadKey("upgrade-authority");
  const treasury = loadKey("treasury");
  const kp = loadKey(DESK_KEY);
  const cfg = await program(treasury).account.config.fetch(configPda());
  if ((await connection.getBalance(kp.publicKey)) < 0.15e9) log(`fund ${DESK_KEY} 0.15 SOL (backup + view account rent, fees)`, await sendTx([SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: kp.publicKey, lamports: 0.15e9 })], ua));
  if ((await tokenBal(kp.publicKey)) < BigInt(BOND)) log(`fund ${DESK_KEY} ${BOND / U} mUSDC stake from treasury`, await sendTx([createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata(kp.publicKey), kp.publicKey, MINT), createTransferInstruction(ata(treasury.publicKey), ata(kp.publicKey), treasury.publicKey, BOND)], treasury));

  const lockTs = now() + DAYS * 86400;
  const endTs = lockTs + POST_LOCK_SECS;
  const market = await launchFairGroup({ connection, resolver: loadKey("resolver"), treasury, collateralMint: MINT, name: `${LABEL} 1X2`.slice(0, 64), endTs, targets: TARGETS, liquidityPerLegRaw: BigInt(20 * U), onStep: (step, sig) => log(`market: ${step}`, sig) });
  const desk = deskPda(kp.publicKey);
  const call = callPda(desk, market.group);
  const salt = newSalt();
  const reasoning = { kind: "precall.practice.v1", note: "PRACTICE pick on a test market; not a real match and not a forecast", desk: DESK_KEY, match: LABEL, outcome: "home" };
  const rsha = reasoningHash(reasoning);
  const revealDeadline = lockTs + Number(cfg.revealWindowSecs);
  const payload: RevealPayload = { v: 1, call: call.toBase58(), desk: DESK_KEY, deskAuthority: kp.publicKey.toBase58(), group: market.group.toBase58(), outcome: PICK, salt: Buffer.from(salt).toString("hex"), reasoning, reasoningSha256: Buffer.from(rsha).toString("hex"), lockTs, revealDeadline };
  saveLocal(payload);
  await backupRevealSecret({ connection, desk: kp, group: market.group, payload, log: (w, s) => log(`${DESK_KEY}: ${w}`, s) });
  await writeViewCopy({ connection, desk: kp, group: market.group, payload, log: (w, s) => log(`${DESK_KEY}: ${w}`, s) });
  const sig = await program(kp)
    .methods.publishCall({ commitment: Array.from(computeCommitment(call, PICK, salt, rsha)), bond: new BN(BOND), unlockPrice: new BN(UNLOCK), lockTs: new BN(lockTs), revealDeadline: new BN(revealDeadline), gatesBitmap: 15, confidenceBps: CONFIDENCE_BPS })
    .accountsPartial({ authority: kp.publicKey, config: configPda(), desk, marketGroup: market.group, call, vault: vaultPda(call), usdcMint: MINT, authorityToken: ata(kp.publicKey) })
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
    .rpc();
  log(`publish_call ${DESK_KEY} (commitment only; lock ${new Date(lockTs * 1000).toISOString()})`, sig);
  const prices = (await readLegPrices(connection, MINT, market.legs)).map((l) => l.price);
  const lineBps = prices.map((x) => Math.max(1, Math.min(9999, Math.round(x * 10_000))));
  const rs = await program(kp).methods.initRecord({ lineBps, label: fixed(LABEL, 64), eventId: fixed("practice", 16) }).accountsPartial({ authority: kp.publicKey, desk, call, record: recordPda(call) }).rpc();
  log(`init_record ${DESK_KEY} (line at publish ${lineBps.join("/")} bps)`, rs);
  const file = path.join(ROOT, `research/evidence/practice-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify({ kind: "practice", note: "PRACTICE pick on a test market: not a real match, never in the result registry", label: LABEL, group: market.group.toBase58(), legs: market.legs.map((l) => l.toBase58()), call: call.toBase58(), desk: DESK_KEY, lockTs, endTs, revealDeadline, lineBps, publishSignature: sig, recordSignature: rs, marketSignatures: [...market.signatures, ...market.repriceSignatures, ...market.liquiditySignatures] }, null, 2) + "\n");
  console.log(`${LABEL}: call ${call.toBase58()} group ${market.group.toBase58()} -> ${path.relative(ROOT, file)}`);
}

async function status() {
  for (const f of fs.readdirSync(path.join(ROOT, "research/evidence")).filter((x) => x.startsWith("practice-"))) {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, "research/evidence", f), "utf8"));
    const c = await program(loadKey("relayer")).account.call.fetchNullable(new PublicKey(j.call));
    console.log(f, j.call, c ? { lock: new Date(Number(c.lockTs) * 1000).toISOString(), unlocks: c.unlockCount, result: Object.keys(c.result)[0] } : "closed");
  }
}

const mode = process.argv[2];
if (mode === "setup") {
  const lease = new Lease("markets"); // market creation is single-writer, like the council run
  const busy = await lease.acquire();
  if (busy) throw new Error(`markets lease held by ${busy.holder}; not creating the practice market`);
  const t = setInterval(() => void lease.acquire(), 30_000);
  try {
    await setup();
  } finally {
    clearInterval(t);
    await lease.release();
  }
} else if (mode === "status") await status();
else throw new Error("usage: practice.ts setup|status");
process.exit(0);
