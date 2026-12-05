// REHEARSAL of the real settlement path on PAST matches (never a live call, never shown as one).
// Each rehearsal market is a throwaway pm-AMM group named "REHEARSAL (past match) ...", with one
// call from a test desk (desk-test-a / desk-test-b) on the same terms as a real call (bond 20 mUSDC,
// unlock 1 mUSDC, reveal deadline lock + config window), its secret backed up exactly like a real
// call. Everything after publish is done by the worker loop, the same code that settles real calls:
// demo-user unlock before lock, withdraw at lock + 15 min, reveal, resolve from the REAL result of
// the past match (ESPN + a second independent source), observe, settle delay, settle, claims, close.
//
//   tsx scripts/rehearsal.ts setup     creates the markets + calls; writes research/evidence/rehearsal-<ts>.json
//   tsx scripts/rehearsal.ts status    prints each call's on-chain state
// Every tx goes to research/OPS_LOG.md.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { callPda, computeCommitment, configPda, deskPda, newSalt, reasoningHash, vaultPda, type Outcome } from "../packages/sdk/src/index.ts";
import { launchFairGroup } from "../packages/sdk/src/pmAmmOps.ts";
import { backupRevealSecret } from "../apps/worker/src/reveal/backup.ts";
import { saveLocal, type RevealPayload } from "../apps/worker/src/reveal/secrets.ts";
import type { FixtureRef } from "../apps/worker/src/results/sources.ts";
import { loadKey, type KeyName } from "./keys.ts";
import { conn } from "./rpc.ts";
import { Lease } from "../apps/worker/src/runtime/lease.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const ROOT = path.resolve(import.meta.dirname, "..");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT!);
const U = 1_000_000;
const BOND = 20 * U; // same as CALL_TERMS.bondRaw
const UNLOCK = 1 * U; // same as CALL_TERMS.unlockPriceRaw
const LOCK_IN_SECS = 20 * 60; // lock 20 min after publish: the worker's demo-user unlock runs first
const OUTCOMES = ["home", "draw", "away"] as const;

// Two finished Bundesliga matches: both result sources (ESPN + OpenLigaDB) cover them.
// One call that the real result makes a Win, one a Loss. Picks are fixed in advance; this is a
// rehearsal of the money path, not a forecast.
const PLAN: { fixture: FixtureRef; desk: KeyName; outcome: Outcome; expect: "Win" | "Loss"; targets: [number, number, number] }[] = [
  { fixture: { league: "ger.1", eventId: "401884718", home: "Bayern Munich", away: "SC Paderborn 07", kickoff: "2026-12-04T19:30:00Z" }, desk: "desk-test-a", outcome: 0, expect: "Win", targets: [0.8, 0.12, 0.08] },
  { fixture: { league: "ger.1", eventId: "401884717", home: "RB Leipzig", away: "Mainz", kickoff: "2026-12-05T14:30:00Z" }, desk: "desk-test-b", outcome: 0, expect: "Loss", targets: [0.55, 0.24, 0.21] },
];

const connection = conn();
const ex = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const now = () => Math.floor(Date.now() / 1000);
const log = (what: string, sig: string) => {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | REHEARSAL (past match): ${what} | rehearsal of the real settlement path | ${ex(sig)} |\n`);
  console.log(`${what}: ${ex(sig)}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const program = (kp: Keypair): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" }));
const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(MINT, owner);
async function sendTx(ixs: Parameters<Transaction["add"]>, signer: Keypair) {
  const sig = await connection.sendTransaction(new Transaction().add(...ixs), [signer]);
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}
const tokenBal = async (owner: PublicKey) => ((await connection.getAccountInfo(ata(owner))) ? BigInt((await connection.getTokenAccountBalance(ata(owner))).value.amount) : 0n);

async function setup() {
  const ua = loadKey("upgrade-authority");
  const treasury = loadKey("treasury");
  const cfg = await program(treasury).account.config.fetch(configPda());
  const minPost = Number(cfg.minPostLockTradingSecs);
  const reports = [];
  const file = path.join(ROOT, `research/evidence/rehearsal-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const out = { kind: "rehearsal", note: "REHEARSAL on past matches: throwaway markets, test desks, never a live call", ranAt: new Date().toISOString(), dryRun: false, reports };
  for (const p of PLAN) {
    const kp = loadKey(p.desk);
    if ((await connection.getBalance(kp.publicKey)) < 0.1e9) log(`fund ${p.desk} 0.1 SOL (backup account rent 0.0217 SOL + fees)`, await sendTx([SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: kp.publicKey, lamports: 0.1e9 })], ua));
    if ((await tokenBal(kp.publicKey)) < BigInt(BOND)) log(`fund ${p.desk} ${BOND / U + 1} mUSDC bond from treasury`, await sendTx([createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata(kp.publicKey), kp.publicKey, MINT), createTransferInstruction(ata(treasury.publicKey), ata(kp.publicKey), treasury.publicKey, BOND + U)], treasury));

    const lockTs = now() + LOCK_IN_SECS;
    const endTs = lockTs + minPost + 120;
    const label = `REHEARSAL (past match) ${p.fixture.home} v ${p.fixture.away}`;
    const market = await launchFairGroup({ connection, resolver: loadKey("resolver"), treasury, collateralMint: MINT, name: label.slice(0, 64), endTs, targets: p.targets, liquidityPerLegRaw: BigInt(20 * U), onStep: (step, sig) => log(`market ${p.fixture.home} v ${p.fixture.away}: ${step}`, sig) });
    const desk = deskPda(kp.publicKey);
    const call = callPda(desk, market.group);
    const salt = newSalt();
    const reasoning = { kind: "precall.rehearsal.v1", note: "REHEARSAL on a past match; not a live call", desk: p.desk, eventId: p.fixture.eventId, match: `${p.fixture.home} v ${p.fixture.away}`, kickoff: p.fixture.kickoff, outcome: OUTCOMES[p.outcome] };
    const rsha = reasoningHash(reasoning);
    const revealDeadline = lockTs + Number(cfg.revealWindowSecs);
    const payload: RevealPayload = { v: 1, call: call.toBase58(), desk: p.desk, deskAuthority: kp.publicKey.toBase58(), group: market.group.toBase58(), outcome: p.outcome, salt: Buffer.from(salt).toString("hex"), reasoning, reasoningSha256: Buffer.from(rsha).toString("hex"), lockTs, revealDeadline };
    saveLocal(payload);
    await backupRevealSecret({ connection, desk: kp, group: market.group, payload, log: (w, s) => log(`${p.desk}: ${w}`, s) });
    const sig = await program(kp)
      .methods.publishCall({ commitment: Array.from(computeCommitment(call, p.outcome, salt, rsha)), bond: new BN(BOND), unlockPrice: new BN(UNLOCK), lockTs: new BN(lockTs), revealDeadline: new BN(revealDeadline), gatesBitmap: 15, confidenceBps: 5000 })
      .accountsPartial({ authority: kp.publicKey, config: configPda(), desk, marketGroup: market.group, call, vault: vaultPda(call), usdcMint: MINT, authorityToken: ata(kp.publicKey) })
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
      .rpc();
    log(`publish_call ${p.desk} on ${p.fixture.home} v ${p.fixture.away} (commitment only; expected ${p.expect} from the real result)`, sig);
    reports.push({ fixture: p.fixture, label, group: market.group.toBase58(), legs: market.legs.map((l) => l.toBase58()), lockTs, endTs, expect: p.expect, marketSignatures: [...market.signatures, ...market.repriceSignatures, ...market.liquiditySignatures], decisions: [{ desk: p.desk, call: call.toBase58(), signature: sig }] });
    fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n"); // after each call: the worker picks it up
    console.log(`${label}: call ${call.toBase58()} lock ${new Date(lockTs * 1000).toISOString()} market end ${new Date(endTs * 1000).toISOString()}`);
  }
  console.log(`-> ${path.relative(ROOT, file)}`);
}

async function status() {
  const files = fs.readdirSync(path.join(ROOT, "research/evidence")).filter((f) => f.startsWith("rehearsal-"));
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, "research/evidence", f), "utf8"));
    for (const r of j.reports) {
      const c = await program(loadKey("relayer")).account.call.fetchNullable(new PublicKey(r.decisions[0].call));
      console.log(r.label, r.decisions[0].call, c ? { revealed: c.revealed, result: Object.keys(c.result)[0], unlocks: c.unlockCount, seen: Number(c.resolutionSeenTs), deskClaimed: c.deskClaimed } : "closed");
    }
  }
}

const mode = process.argv[2];
if (mode === "setup") {
  // Market creation is single-writer: same "markets" lease as the council run.
  const lease = new Lease("markets");
  const busy = await lease.acquire();
  if (busy) throw new Error(`markets lease held by ${busy.holder}; not creating rehearsal markets`);
  const t = setInterval(() => void lease.acquire(), 30_000);
  try {
    await setup();
  } finally {
    clearInterval(t);
    await lease.release();
  }
}
else if (mode === "status") await status();
else throw new Error("usage: rehearsal.ts setup|status");
process.exit(0);
