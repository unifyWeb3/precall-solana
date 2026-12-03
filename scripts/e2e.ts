// Scripted devnet E2E on a TEST MARKET (never a real match): publish -> unlock -> desk position ->
// resolve -> observe -> reveal -> settle -> claim -> close, covering a Win, a Loss (unlockers
// refunded plus a capped share) and the sybil-safe payout math.
// Uses TEST desks (desk-test-a/b) so test calls never touch the Sharp/Volume desk records.
//
//   tsx scripts/e2e.ts setup   # create market + test desks, publish 2 calls, unlock (lock = now + 6 min)
//   tsx scripts/e2e.ts step    # run whatever steps are due now; rerun until it prints DONE
//
// State: research/evidence/e2e-state.json. Every tx: research/OPS_LOG.md.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,

} from "@solana/spl-token";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { callPda, computeCommitment, configPda, deskPda, newSalt, reasoningHash, unlockPda, vaultPda, type Outcome } from "../packages/sdk/src/index.ts";
import { launchFairGroup, pmClient } from "../packages/sdk/src/pmAmmOps.ts";
import { loadKey, type KeyName } from "./keys.ts";
import { conn } from "./rpc.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const ROOT = path.resolve(import.meta.dirname, "..");
const STATE = path.join(ROOT, "research/evidence/e2e-state.json");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const U = 1_000_000; // 1 mUSDC
const BOND = 10 * U;
const UNLOCK_PRICE = 1 * U;
const LOCK_IN_SECS = 6 * 60;
const POST_LOCK_SECS = 7200 + 120; // config min_post_lock_trading_secs = 7200
const WINNING_LEG: Outcome = 2; // the test market resolves "away"; desk A calls away (Win), desk B home (Loss)

const connection = conn();
const ex = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const now = () => Math.floor(Date.now() / 1000);
function log(what: string, sig: string) {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | E2E test market: ${what} | scripted E2E | ${ex(sig)} |\n`);
  console.log(`${what}: ${ex(sig)}`);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const program = (k: KeyName): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(loadKey(k)), { commitment: "confirmed" }));
const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(MINT, owner);
const bal = async (owner: PublicKey) => ((await connection.getAccountInfo(ata(owner))) ? BigInt((await connection.getTokenAccountBalance(ata(owner))).value.amount) : 0n);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (s: string) => Array.from(Buffer.from(s, "hex"));

interface CallState {
  desk: KeyName;
  outcome: Outcome;
  call: string;
  salt: string;
  reasoning: string;
  reasoningSha: string;
  unlockers: { beneficiary: KeyName; payer: KeyName }[];
}
interface State {
  group: string;
  legs: string[];
  lockTs: number;
  endTs: number;
  revealDeadline: number;
  calls: CallState[];
  done: Record<string, string>; // step -> signature
  balances: Record<string, string>;
}
const load = (): State => JSON.parse(fs.readFileSync(STATE, "utf8"));
const save = (s: State) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2) + "\n");

async function sendTx(ixs: Parameters<Transaction["add"]>, signer: Keypair) {
  const tx = new Transaction().add(...ixs);
  return connection.sendTransaction(tx, [signer]).then(async (sig) => {
    await connection.confirmTransaction(sig, "confirmed");
    return sig;
  });
}

async function setup() {
  if (fs.existsSync(STATE)) throw new Error(`${STATE} exists; delete it to start a new E2E`);
  const ua = loadKey("upgrade-authority");
  const treasury = loadKey("treasury");
  // Fund test keys: SOL from the upgrade authority, mUSDC from the treasury.
  const fund: [KeyName, number, number][] = [["desk-test-a", 0.05, 15], ["desk-test-b", 0.05, 15], ["demo-user-2", 0.02, 0]];
  for (const [k, sol, usdc] of fund) {
    const pk = loadKey(k).publicKey;
    if ((await connection.getBalance(pk)) < sol * 1e9 / 2) log(`fund ${k} ${sol} SOL`, await sendTx([SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: pk, lamports: Math.round(sol * 1e9) })], ua));
    if (usdc) {
      const ixs = [createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata(pk), pk, MINT), createTransferInstruction(ata(treasury.publicKey), ata(pk), treasury.publicKey, usdc * U)];
      log(`fund ${k} ${usdc} mUSDC from treasury`, await sendTx(ixs, treasury));
    }
  }
  for (const [k, name] of [["desk-test-a", "TEST desk A"], ["desk-test-b", "TEST desk B"]] as const) {
    const authority = loadKey(k).publicKey;
    const desk = deskPda(authority);
    if (await connection.getAccountInfo(desk)) continue;
    const nm = new Uint8Array(32);
    nm.set(new TextEncoder().encode(name));
    log(`init_desk ${name}`, await program(k).methods.initDesk(Array.from(nm)).accountsPartial({ authority, config: configPda(), desk }).rpc());
  }

  const lockTs = now() + LOCK_IN_SECS;
  const endTs = lockTs + POST_LOCK_SECS;
  const market = await launchFairGroup({
    connection,
    resolver: loadKey("resolver"),
    treasury,
    collateralMint: MINT,
    name: "PRECALL TEST MARKET (not a real match)",
    endTs,
    targets: [0.4, 0.27, 0.33],
    liquidityPerLegRaw: BigInt(20 * U),
    onStep: (step, sig) => log(`market ${step}`, sig),
  });
  const group = market.group;
  const s: State = { group: group.toBase58(), legs: market.legs.map((l) => l.toBase58()), lockTs, endTs, revealDeadline: lockTs + 4 * 3600, calls: [], done: {}, balances: {} };

  const plan: [KeyName, Outcome, CallState["unlockers"]][] = [
    ["desk-test-a", 2, [{ beneficiary: "demo-user", payer: "demo-user" }, { beneficiary: "demo-user-2", payer: "relayer" }]],
    ["desk-test-b", 0, [{ beneficiary: "demo-user", payer: "demo-user" }, { beneficiary: "demo-user-2", payer: "relayer" }]],
  ];
  for (const [k, outcome, unlockers] of plan) {
    const authority = loadKey(k).publicKey;
    const desk = deskPda(authority);
    const call = callPda(desk, group);
    const salt = newSalt();
    const reasoning = { test: true, note: "E2E test market, not a real match", outcome };
    const rsha = reasoningHash(reasoning);
    const commitment = computeCommitment(call, outcome, salt, rsha);
    const sig = await program(k)
      .methods.publishCall({ commitment: Array.from(commitment), bond: new BN(BOND), unlockPrice: new BN(UNLOCK_PRICE), lockTs: new BN(lockTs), revealDeadline: new BN(s.revealDeadline), gatesBitmap: 15, confidenceBps: 5500 })
      .accountsPartial({ authority, config: configPda(), desk, marketGroup: group, call, vault: vaultPda(call), usdcMint: MINT, authorityToken: ata(authority) })
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
      .rpc();
    log(`publish_call ${k} (commitment only; outcome hidden)`, sig);
    s.calls.push({ desk: k, outcome, call: call.toBase58(), salt: hex(salt), reasoning: JSON.stringify(reasoning), reasoningSha: hex(rsha), unlockers });
    save(s);
    for (const u of unlockers) {
      const beneficiary = loadKey(u.beneficiary).publicKey;
      const payer = loadKey(u.payer).publicKey;
      const m = u.payer === u.beneficiary ? "unlock" : "unlockFor";
      const usig = await program(u.payer)
        .methods[m]()
        .accountsPartial({ payer, beneficiary, config: configPda(), desk, call, unlock: unlockPda(call, beneficiary), vault: vaultPda(call), usdcMint: MINT, payerToken: ata(payer) })
        .rpc();
      log(`${m === "unlock" ? "unlock" : "unlock_for (relayer pays)"} ${k} for ${u.beneficiary}`, usig);
    }
  }
  for (const k of ["demo-user", "demo-user-2", "desk-test-a", "desk-test-b"] as KeyName[]) s.balances[`${k}.afterSetup`] = (await bal(loadKey(k).publicKey)).toString();
  save(s);
  console.log(`setup done. lock ${new Date(lockTs * 1000).toISOString()}, market end ${new Date(endTs * 1000).toISOString()}`);
}

async function step() {
  const s = load();
  const group = new PublicKey(s.group);
  const legs = s.legs.map((l) => new PublicKey(l));
  const t = now();
  const once = async (key: string, fn: () => Promise<string>) => {
    if (s.done[key]) return;
    s.done[key] = await fn();
    log(key, s.done[key]!);
    save(s);
  };

  // After lock and before market end: desk A takes its own position (brief: only after lock_ts).
  if (t > s.lockTs && t < s.endTs - 60) {
    const a = s.calls[0]!;
    await once("desk position: TEST desk A buys 2 mUSDC YES on its called leg after lock", async () => {
      const kp = loadKey(a.desk);
      const c = pmClient(connection, kp, MINT);
      const leg = legs[a.outcome]!;
      return c.sendIxs([
        ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
        ...[c.yesMint(leg), c.noMint(leg)].map((m) => createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, getAssociatedTokenAddressSync(m, kp.publicKey), kp.publicKey, m)),
        await c.ix.swap({ signer: kp.publicKey, market: leg, direction: "usdcToYes", amountIn: 2 * U, minOutput: 0, creatorAuthority: loadKey("resolver").publicKey }),
      ]);
    });
  }
  // Reveal (allowed from lock until the reveal deadline).
  if (t > s.lockTs) {
    for (const c of s.calls) {
      await once(`reveal ${c.desk} outcome ${c.outcome}`, () =>
        program(c.desk).methods.reveal(c.outcome, unhex(c.salt), unhex(c.reasoningSha)).accountsPartial({ authority: loadKey(c.desk).publicKey, desk: deskPda(loadKey(c.desk).publicKey), call: new PublicKey(c.call) }).rpc(),
      );
    }
  }
  if (t < s.endTs) return console.log(`waiting for market end ${new Date(s.endTs * 1000).toISOString()} (${s.endTs - t}s)`);

  await once(`resolver resolves test group: winning leg ${WINNING_LEG}`, async () => {
    const r = pmClient(connection, loadKey("resolver"), MINT);
    await r.flows.resolveGroup({ group, legMarkets: legs, winningLeg: WINNING_LEG });
    const sigs = await connection.getSignaturesForAddress(group, { limit: 5 });
    return sigs[0]!.signature;
  });
  for (const c of s.calls) {
    await once(`observe_resolution ${c.desk}`, () => program("relayer").methods.observeResolution().accountsPartial({ config: configPda(), call: new PublicKey(c.call), marketGroup: group }).rpc());
  }
  const cfg = await program("relayer").account.config.fetch(configPda());
  for (const c of s.calls) {
    const call = await program("relayer").account.call.fetch(new PublicKey(c.call));
    const readyAt = Number(call.resolutionSeenTs) + Number(cfg.settlementDelaySecs);
    if (now() < readyAt) return console.log(`waiting for settlement delay until ${new Date(readyAt * 1000).toISOString()}`);
    const desk = deskPda(loadKey(c.desk).publicKey);
    await once(`settle ${c.desk}`, () =>
      program("relayer").methods.settle().accountsPartial({ config: configPda(), desk, call: new PublicKey(c.call), vault: vaultPda(new PublicKey(c.call)), insuranceVault: cfg.insuranceVault, usdcMint: MINT }).rpc(),
    );
  }
  for (const c of s.calls) {
    const callPk = new PublicKey(c.call);
    const authority = loadKey(c.desk).publicKey;
    const desk = deskPda(authority);
    const res = Object.keys((await program("relayer").account.call.fetch(callPk)).result)[0];
    s.balances[`${c.desk}.result`] = res!;
    if (res === "win" || res === "void")
      await once(`claim_desk ${c.desk} (${res})`, () => program("relayer").methods.claimDesk().accountsPartial({ desk, call: callPk, vault: vaultPda(callPk), usdcMint: MINT, destination: ata(authority) }).rpc());
    for (const u of c.unlockers) {
      const b = loadKey(u.beneficiary).publicKey;
      await once(`claim_unlocker ${c.desk} ${u.beneficiary} (${res})`, () =>
        program("relayer").methods.claimUnlocker().accountsPartial({ config: configPda(), call: callPk, unlock: unlockPda(callPk, b), rentReceiver: loadKey(u.payer).publicKey, vault: vaultPda(callPk), usdcMint: MINT, destination: ata(b) }).rpc(),
      );
    }
    await once(`close_call ${c.desk}`, () => program("relayer").methods.closeCall().accountsPartial({ desk, deskAuthority: authority, call: callPk, vault: vaultPda(callPk) }).rpc());
  }
  for (const k of ["demo-user", "demo-user-2", "desk-test-a", "desk-test-b"] as KeyName[]) s.balances[`${k}.final`] = (await bal(loadKey(k).publicKey)).toString();
  save(s);
  console.log("DONE", JSON.stringify(s.balances));
}

const mode = process.argv[2];
if (mode === "setup") await setup();
else if (mode === "step") await step();
else throw new Error("usage: e2e.ts setup|step");
process.exit(0);
