// Devnet test of the reveal-secret backups on a TEST MARKET (never a real match), desk-test-a:
//   setup    new test market; secret saved locally, sealed (fresh nonce, padded to 8 KiB) into the
//            call's RevealBackup account + JSON copy, read back and decrypted; then publish_call
//            with reveal deadline = lock + config window (24 h).
//   restore  delete the local secret; restore from the JSON copy (check); delete again; restore
//            from the on-chain account. Each restore is verified against the on-chain commitment.
//   step     the production crank: at lock + 15 min withdraw treasury liquidity, confirm on chain
//            that no treasury LP shares remain, then reveal with the restored secret. After market
//            end: resolve, observe, settle, claim, close the call, close the backup (rent back).
// State (no secrets): research/evidence/backup-test-state.json. Every tx: research/OPS_LOG.md.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { backupPda, callPda, computeCommitment, configPda, deskPda, newSalt, reasoningHash, vaultPda, type Outcome } from "../packages/sdk/src/index.ts";
import { launchFairGroup, pmClient } from "../packages/sdk/src/pmAmmOps.ts";
import { backupRevealSecret, closeRevealBackup, readOnChain } from "../apps/worker/src/reveal/backup.ts";
import { restoreSecrets } from "../apps/worker/src/reveal/restore.ts";
import { deleteLocal, loadLocal, saveLocal, samePayload, type RevealPayload } from "../apps/worker/src/reveal/secrets.ts";
import { withdrawThenReveal } from "../apps/worker/src/crank/reveal.ts";
import { loadKey, type KeyName } from "./keys.ts";
import { conn } from "./rpc.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const ROOT = path.resolve(import.meta.dirname, "..");
const STATE = path.join(ROOT, "research/evidence/backup-test-state.json");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const U = 1_000_000;
const DESK: KeyName = "desk-test-a";
const OUTCOME: Outcome = 1; // the test desk calls "draw"; the test market resolves draw (Win)
const BOND = 2 * U;

const connection = conn();
const ex = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const now = () => Math.floor(Date.now() / 1000);
function log(what: string, sig: string) {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | Reveal-backup test (TEST market): ${what} | backup restore test | ${ex(sig)} |\n`);
  console.log(`${what}: ${ex(sig)}`);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const program = (k: KeyName): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(loadKey(k)), { commitment: "confirmed" }));
const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(MINT, owner);
async function sendTx(ixs: Parameters<Transaction["add"]>, signer: Keypair) {
  const sig = await connection.sendTransaction(new Transaction().add(...ixs), [signer]);
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}

interface State {
  group: string;
  legs: string[];
  call: string;
  backup: string;
  lockTs: number;
  endTs: number;
  revealDeadline: number;
  done: Record<string, string>;
  checks: Record<string, string>;
}
const load = (): State => JSON.parse(fs.readFileSync(STATE, "utf8"));
const save = (s: State) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2) + "\n");

async function setup() {
  if (fs.existsSync(STATE)) throw new Error(`${STATE} exists`);
  const kp = loadKey(DESK);
  const ua = loadKey("upgrade-authority");
  const treasury = loadKey("treasury");
  if ((await connection.getBalance(kp.publicKey)) < 0.1e9) log(`fund ${DESK} 0.1 SOL (backup account rent ~0.059 SOL)`, await sendTx([SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: kp.publicKey, lamports: 0.1e9 })], ua));
  const bal = (await connection.getAccountInfo(ata(kp.publicKey))) ? BigInt((await connection.getTokenAccountBalance(ata(kp.publicKey))).value.amount) : 0n;
  if (bal < BigInt(BOND)) log(`fund ${DESK} 3 mUSDC from treasury`, await sendTx([createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata(kp.publicKey), kp.publicKey, MINT), createTransferInstruction(ata(treasury.publicKey), ata(kp.publicKey), treasury.publicKey, 3 * U)], treasury));

  const lockTs = now() + 12 * 60;
  const endTs = lockTs + 7200 + 120;
  const market = await launchFairGroup({ connection, resolver: loadKey("resolver"), treasury, collateralMint: MINT, name: "PRECALL TEST MARKET 2 (not a real match)", endTs, targets: [0.4, 0.27, 0.33], liquidityPerLegRaw: BigInt(20 * U), onStep: (step, sig) => log(`market ${step}`, sig) });
  const desk = deskPda(kp.publicKey);
  const call = callPda(desk, market.group);
  const cfg = await program(DESK).account.config.fetch(configPda());
  const revealDeadline = lockTs + Number(cfg.revealWindowSecs);
  const salt = newSalt();
  const reasoning = { test: true, note: "reveal-backup test on a TEST market, not a real match", outcome: OUTCOME };
  const rsha = reasoningHash(reasoning);
  const payload: RevealPayload = { v: 1, call: call.toBase58(), desk: DESK, deskAuthority: kp.publicKey.toBase58(), group: market.group.toBase58(), outcome: OUTCOME, salt: Buffer.from(salt).toString("hex"), reasoning, reasoningSha256: Buffer.from(rsha).toString("hex"), lockTs, revealDeadline };
  saveLocal(payload);
  const b = await backupRevealSecret({ connection, desk: kp, group: market.group, payload, log });
  const s: State = { group: market.group.toBase58(), legs: market.legs.map((l) => l.toBase58()), call: call.toBase58(), backup: b.account.toBase58(), lockTs, endTs, revealDeadline, done: {}, checks: { backupTxs: String(b.signatures.length), jsonCopy: b.jsonFile } };
  save(s);
  const sig = await program(DESK)
    .methods.publishCall({ commitment: Array.from(computeCommitment(call, OUTCOME, salt, rsha)), bond: new BN(BOND), unlockPrice: new BN(U), lockTs: new BN(lockTs), revealDeadline: new BN(revealDeadline), gatesBitmap: 15, confidenceBps: 5000 })
    .accountsPartial({ authority: kp.publicKey, config: configPda(), desk, marketGroup: market.group, call, vault: vaultPda(call), usdcMint: MINT, authorityToken: ata(kp.publicKey) })
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
    .rpc();
  s.done.publish = sig;
  save(s);
  log(`publish_call ${DESK} (commitment only), reveal deadline lock + ${Number(cfg.revealWindowSecs) / 3600} h`, sig);
  const onchain = await program(DESK).account.call.fetch(call);
  console.log(`lock ${new Date(lockTs * 1000).toISOString()} | deadline on chain ${new Date(Number(onchain.revealDeadline) * 1000).toISOString()} | backup ${b.account.toBase58()} (${(await connection.getAccountInfo(b.account))!.data.length} bytes)`);
}

async function restore() {
  const s = load();
  const original = loadLocal(s.call);
  if (!original) throw new Error("no local secret to start from");
  const fp = (p: RevealPayload) => reasoningHash({ o: p.outcome, s: p.salt, r: p.reasoningSha256 });
  const want = Buffer.from(fp(original)).toString("hex");
  for (const source of ["json", "chain"] as const) {
    deleteLocal(s.call);
    if (loadLocal(s.call)) throw new Error("local secret still present after delete");
    const r = await restoreSecrets({ connection, only: s.call, sources: [source] });
    const got = loadLocal(s.call);
    const ok = r.length === 1 && r[0]!.status === "restored" && !!got && samePayload(got, original) && Buffer.from(fp(got)).toString("hex") === want;
    s.checks[`restore-from-${source}`] = `${ok ? "PASS" : "FAIL"} ${new Date().toISOString()} ${r.map((x) => `${x.status}:${x.detail}`).join(";")}`;
    save(s);
    console.log(`restore from ${source}: ${s.checks[`restore-from-${source}`]}`);
    if (!ok) throw new Error(`restore from ${source} failed`);
  }
  // Leave the chain-restored copy in place: the crank reveals with it.
}

async function step() {
  const s = load();
  const call = new PublicKey(s.call);
  const group = new PublicKey(s.group);
  const legs = s.legs.map((l) => new PublicKey(l));
  const once = async (key: string, fn: () => Promise<string>) => {
    if (s.done[key]) return;
    s.done[key] = await fn();
    log(key, s.done[key]!);
    save(s);
  };
  if (!s.done.reveal) {
    const r = await withdrawThenReveal({ connection, mint: MINT, treasury: loadKey("treasury"), desk: loadKey(DESK), call, log });
    console.log(`crank: ${r.status} ${r.detail}`);
    if (r.status === "revealed") {
      s.done.reveal = r.signatures[r.signatures.length - 1]!;
      s.checks.revealAt = `${new Date().toISOString()} (lock + ${Math.round((now() - s.lockTs) / 60)} min)`;
      save(s);
    } else if (r.status !== "already-revealed") return;
  }
  if (now() < s.endTs) return console.log(`waiting for market end ${new Date(s.endTs * 1000).toISOString()} (${s.endTs - now()}s)`);
  await once(`resolver resolves test group 2: winning leg ${OUTCOME}`, async () => {
    await pmClient(connection, loadKey("resolver"), MINT).flows.resolveGroup({ group, legMarkets: legs, winningLeg: OUTCOME });
    return (await connection.getSignaturesForAddress(group, { limit: 1 }))[0]!.signature;
  });
  await once("observe_resolution", () => program("relayer").methods.observeResolution().accountsPartial({ config: configPda(), call, marketGroup: group }).rpc());
  const cfg = await program("relayer").account.config.fetch(configPda());
  if (!s.done.settle) {
    const c = await program("relayer").account.call.fetch(call);
    const readyAt = Number(c.resolutionSeenTs) + Number(cfg.settlementDelaySecs);
    if (now() < readyAt) return console.log(`waiting for settlement delay until ${new Date(readyAt * 1000).toISOString()}`);
  }
  const kp = loadKey(DESK);
  const desk = deskPda(kp.publicKey);
  await once("settle", () => program("relayer").methods.settle().accountsPartial({ config: configPda(), desk, call, vault: vaultPda(call), insuranceVault: cfg.insuranceVault, usdcMint: MINT }).rpc());
  await once("claim_desk", () => program("relayer").methods.claimDesk().accountsPartial({ desk, call, vault: vaultPda(call), usdcMint: MINT, destination: ata(kp.publicKey) }).rpc());
  await once("close_call", () => program("relayer").methods.closeCall().accountsPartial({ desk, deskAuthority: kp.publicKey, call, vault: vaultPda(call) }).rpc());
  const rent = (await connection.getAccountInfo(backupPda(call)))?.lamports ?? 0;
  await once(`close_backup (returns ${rent / 1e9} SOL rent to the desk)`, () => closeRevealBackup(connection, kp, call));
  s.checks.backupClosed = String(!(await readOnChain(connection, call)));
  save(s);
  console.log("DONE", JSON.stringify(s.checks));
}

const mode = process.argv[2];
if (mode === "setup") await setup();
else if (mode === "restore") await restore();
else if (mode === "step") await step();
else throw new Error("usage: reveal-backup-test.ts setup|restore|step");
process.exit(0);
