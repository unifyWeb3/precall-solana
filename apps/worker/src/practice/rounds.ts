// PRACTICE ROUNDS (user rule, 2026-12-07): a short practice pick every 4 hours so a tester can run
// unlock -> back -> claim without waiting for a real match. Never a real match; every label says
// "Practice round (random result, not a real match)" and every count keeps practice separate.
//
// Timing (bounded by the frozen program and pm-AMM, not chosen):
//   T            round opens: pm-AMM market created, pick committed (only its hash) by the practice desk
//   T .. T+2h    the window: unlock and back
//   T+2h         lock (unlocks close); trading closes at lock + 15 min, the pick is then revealed
//   T+4h         market end: the program needs end >= lock + 2h (min_post_lock_trading), and
//                pm-AMM refuses to resolve before the end (GroupNotExpired)
//   T+4h10m      resolved by the normal resolver path; settled after the 10 min settlement delay
//
// Public rule (shown on the page):
//   pick   = sha256(hash of devnet block P || reveal salt) mod 3, P = the latest finalized block
//            when the round opened (published in a memo at open; the salt is revealed with the pick)
//   result = hash of the first devnet block at or after the market end, mod 3
//            (unknowable while trading is possible: pm-AMM rejects trades after the market end)
//   0 = Home, 1 = Draw, 2 = Away.
//
// Runs after every real-call job in the tick; each step is caught on its own, so a failed round
// never blocks a real reveal, resolution or settlement.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { utils } from "@anchor-lang/core";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction, type Connection, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { callPda, computeCommitment, configPda, deskPda, newSalt, reasoningHash, recordPda, vaultPda, type Outcome } from "../../../../packages/sdk/src/index.ts";
import { launchFairGroup, readLegPrices } from "../../../../packages/sdk/src/pmAmmOps.ts";
import { backupRevealSecret, writeViewCopy } from "../reveal/backup.ts";
import { saveLocal, type RevealPayload } from "../reveal/secrets.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import type { RegGroup } from "../results/registry.ts";

export const PRACTICE_LABEL = "Practice round (random result, not a real match)";
export const ROUND_EVERY_SECS = 4 * 3600;
export const ROUND_WINDOW_SECS = 2 * 3600; // open -> lock
export const ROUND_POST_LOCK_SECS = 2 * 3600 + 60; // program minimum (7200) + 1 min margin
export const PRACTICE_RESOLVE_DELAY_SECS = 10 * 60; // resolve 10 min after the market end
export const MAX_OPEN_ROUNDS = 2;
export const LAST_OPEN = Date.parse("2026-12-16T00:00:00Z") / 1000; // no new round after this
export const PRACTICE_DESK_KEY = "desk-test-a" as const;
const TARGETS: [number, number, number] = [0.34, 0.33, 0.33]; // a random result is 1/3 each
const LIQ_PER_LEG = 20_000_000n; // 20 mUSDC
const BOND = 20_000_000;
const UNLOCK = 1_000_000;
const CONFIDENCE_BPS = 3400; // honest: a random pick is right a third of the time
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const EVIDENCE = path.resolve(import.meta.dirname, "../../../../research/evidence");
const FILE_RE = /^practice-round-.*\.json$/;

export interface Round {
  kind: "practice-round";
  round: number;
  label: string;
  group: string;
  legs: string[];
  call: string;
  desk: string;
  openedAt: number;
  lockTs: number;
  endTs: number;
  revealDeadline: number;
  pickSlot: number;
  pickBlockhash: string;
  openMemoSignature?: string;
  publishSignature: string;
  recordSignature: string;
}

// ---- the public rule (pure, tested) ----
const toBig = (b: Uint8Array) => BigInt(`0x${Buffer.from(b).toString("hex") || "0"}`);
/** Result: the block hash (32 bytes, big-endian number) mod 3. */
export const resultLeg = (blockhashB58: string): 0 | 1 | 2 => Number(toBig(utils.bytes.bs58.decode(blockhashB58)) % 3n) as 0 | 1 | 2;
/** Pick: sha256(block hash bytes || salt bytes) mod 3. */
export const pickLeg = (blockhashB58: string, saltHex: string): 0 | 1 | 2 =>
  Number(toBig(crypto.createHash("sha256").update(Buffer.concat([Buffer.from(utils.bytes.bs58.decode(blockhashB58)), Buffer.from(saltHex, "hex")])).digest()) % 3n) as 0 | 1 | 2;
export const openMemo = (r: { round: number; call: string; pickSlot: number; pickBlockhash: string }) => `precall-practice v1 round=${r.round} call=${r.call} pick_slot=${r.pickSlot} pick_block=${r.pickBlockhash} rule=sha256(block||salt)%3`;
export const resultMemoText = (group: string, slot: number, hash: string, leg: number) => `precall-practice-result v1 group=${group} slot=${slot} block=${hash} leg=${leg} rule=first_block_at_or_after_end%3`;

/** Should a new round open now? Pure, tested. */
export function roundDue(opts: { now: number; lastOpenedAt: number | null; openCount: number }): boolean {
  if (opts.now >= LAST_OPEN) return false;
  if (opts.openCount >= MAX_OPEN_ROUNDS) return false;
  return opts.lastOpenedAt === null || opts.now - opts.lastOpenedAt >= ROUND_EVERY_SECS;
}

// ---- chain helpers ----
async function blockHashOf(connection: Connection, slot: number): Promise<string | null> {
  try {
    const b = await connection.getBlock(slot, { commitment: "finalized", transactionDetails: "none", rewards: false, maxSupportedTransactionVersion: 0 });
    return b?.blockhash ?? null;
  } catch {
    return null; // skipped slot
  }
}
const blockTimeOf = async (connection: Connection, slot: number) => {
  try {
    return await connection.getBlockTime(slot);
  } catch {
    return null; // skipped
  }
};
/** First produced block at or after `slot` (skips empty slots), with its time. */
async function nextBlock(connection: Connection, slot: number, limit = 40): Promise<{ slot: number; time: number } | null> {
  for (let s = slot; s < slot + limit; s++) {
    const t = await blockTimeOf(connection, s);
    if (t !== null) return { slot: s, time: t };
  }
  return null;
}
/** The first finalized block whose block time is >= ts (binary search over slots). */
export async function firstBlockAtOrAfter(connection: Connection, ts: number): Promise<{ slot: number; time: number; hash: string }> {
  let hi = await connection.getSlot("finalized");
  const hiB = await nextBlock(connection, Math.max(0, hi - 40));
  if (!hiB || hiB.time < ts) throw new Error(`no finalized block at or after ${new Date(ts * 1000).toISOString()} yet`);
  let lo = Math.max(0, hi - Math.ceil(((hiB.time - ts) / 0.4) * 1.5) - 200);
  for (let i = 0; i < 20; i++) {
    const b = await nextBlock(connection, lo);
    if (b && b.time < ts) break;
    lo = Math.max(0, lo - 20_000);
  }
  // invariant: block at/after lo is before ts; block at/after hi is at/after ts
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const b = await nextBlock(connection, mid);
    if (!b || b.time >= ts) hi = mid;
    else lo = b.slot;
  }
  const b = await nextBlock(connection, hi);
  if (!b) throw new Error("no block found");
  const hash = await blockHashOf(connection, b.slot);
  if (!hash) throw new Error(`block ${b.slot} not readable`);
  return { slot: b.slot, time: b.time, hash };
}

// ---- rounds on disk (research/evidence/practice-round-*.json; never in the result registry) ----
export function listRounds(dir = EVIDENCE): Round[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => FILE_RE.test(f))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Round)
    .sort((a, b) => a.round - b.round);
}
/** Rounds as registry groups, so the normal resolve and settle code runs them. */
export const roundGroups = (rounds: Round[]): RegGroup[] =>
  rounds.map((r) => ({
    group: r.group,
    kind: "practice",
    label: `${r.label} #${r.round}`,
    fixture: { kickoff: new Date(r.lockTs * 1000).toISOString(), league: "practice", eventId: `practice-r${r.round}`, home: "Practice", away: `round ${r.round}` },
    calls: [{ call: r.call, deskKey: PRACTICE_DESK_KEY, deskName: "Practice" }],
    source: `practice-round ${r.round}`,
    practice: { endTs: r.endTs },
  }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const prog = (connection: Connection, kp: Keypair): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" }));
const fixed = (str: string, n: number) => Array.from(Buffer.concat([Buffer.from(str, "utf8").subarray(0, n), Buffer.alloc(n)]).subarray(0, n));

/** Opens one round: market, pick from the rule, commitment, backup + view copy, publish, record, open memo. */
export async function openRound(opts: { connection: Connection; mint: PublicKey; round: number; beforeSend: () => void; tx: (what: string, sig: string) => void }): Promise<Round> {
  const { connection, mint } = opts;
  const treasury = loadKey("treasury");
  const ua = loadKey("upgrade-authority");
  const kp = loadKey(PRACTICE_DESK_KEY);
  const ata = (o: PublicKey) => getAssociatedTokenAddressSync(mint, o);
  const send = async (ixs: TransactionInstruction[], signer: Keypair) => {
    opts.beforeSend();
    return sendAndConfirmTransaction(connection, new Transaction().add(...ixs), [signer], { commitment: "confirmed" });
  };
  if ((await connection.getBalance(kp.publicKey)) < 0.1e9) opts.tx(`fund ${PRACTICE_DESK_KEY} 0.15 SOL (backup + view rent, fees)`, await send([SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: kp.publicKey, lamports: 0.15e9 })], ua));
  const bal = (await connection.getAccountInfo(ata(kp.publicKey))) ? BigInt((await connection.getTokenAccountBalance(ata(kp.publicKey))).value.amount) : 0n;
  if (bal < BigInt(BOND)) opts.tx(`fund ${PRACTICE_DESK_KEY} 20 mUSDC stake from treasury`, await send([createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata(kp.publicKey), kp.publicKey, mint), createTransferInstruction(ata(treasury.publicKey), ata(kp.publicKey), treasury.publicKey, BigInt(BOND))], treasury));

  const cfg = await prog(connection, kp).account.config.fetch(configPda());
  const now = Math.floor(Date.now() / 1000);
  const lockTs = now + ROUND_WINDOW_SECS;
  const endTs = lockTs + ROUND_POST_LOCK_SECS;
  const revealDeadline = lockTs + Number(cfg.revealWindowSecs);
  // Pick: from a block that already exists (finalized) and a fresh secret salt.
  const tip = await connection.getSlot("finalized");
  let pickSlot = tip;
  let pickBlockhash: string | null = null;
  for (; pickSlot > tip - 40 && !pickBlockhash; pickSlot--) pickBlockhash = await blockHashOf(connection, pickSlot);
  pickSlot++;
  if (!pickBlockhash) throw new Error("no finalized block readable for the pick");
  const salt = newSalt();
  const saltHex = Buffer.from(salt).toString("hex");
  const outcome = pickLeg(pickBlockhash, saltHex) as Outcome;

  opts.beforeSend();
  const market = await launchFairGroup({ connection, resolver: loadKey("resolver"), treasury, collateralMint: mint, name: `Practice round ${opts.round} 1X2`, endTs, targets: TARGETS, liquidityPerLegRaw: LIQ_PER_LEG, onStep: (step, sig) => opts.tx(`PRACTICE ROUND ${opts.round} market: ${step}`, sig) });
  const desk = deskPda(kp.publicKey);
  const call = callPda(desk, market.group);
  const reasoning = { kind: "precall.practice-round.v1", note: "PRACTICE ROUND: random result, not a real match and not a forecast", rule: "pick = sha256(block hash || salt) mod 3", pickSlot, pickBlockhash, outcome: ["home", "draw", "away"][outcome] };
  const rsha = reasoningHash(reasoning);
  const payload: RevealPayload = { v: 1, call: call.toBase58(), desk: PRACTICE_DESK_KEY, deskAuthority: kp.publicKey.toBase58(), group: market.group.toBase58(), outcome, salt: saltHex, reasoning, reasoningSha256: Buffer.from(rsha).toString("hex"), lockTs, revealDeadline };
  saveLocal(payload);
  await backupRevealSecret({ connection, desk: kp, group: market.group, payload, log: (w, s) => opts.tx(`PRACTICE ROUND ${opts.round} ${PRACTICE_DESK_KEY}: ${w}`, s) });
  await writeViewCopy({ connection, desk: kp, group: market.group, payload, log: (w, s) => opts.tx(`PRACTICE ROUND ${opts.round} ${PRACTICE_DESK_KEY}: ${w}`, s) });
  opts.beforeSend();
  const publishSignature: string = await prog(connection, kp)
    .methods.publishCall({ commitment: Array.from(computeCommitment(call, outcome, salt, rsha)), bond: new BN(BOND), unlockPrice: new BN(UNLOCK), lockTs: new BN(lockTs), revealDeadline: new BN(revealDeadline), gatesBitmap: 15, confidenceBps: CONFIDENCE_BPS })
    .accountsPartial({ authority: kp.publicKey, config: configPda(), desk, marketGroup: market.group, call, vault: vaultPda(call), usdcMint: mint, authorityToken: ata(kp.publicKey) })
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
    .rpc();
  opts.tx(`PRACTICE ROUND ${opts.round} publish_call (commitment only; lock ${new Date(lockTs * 1000).toISOString().slice(0, 16)}Z)`, publishSignature);
  const lineBps = (await readLegPrices(connection, mint, market.legs)).map((l) => Math.max(1, Math.min(9999, Math.round(l.price * 10_000))));
  opts.beforeSend();
  const recordSignature: string = await prog(connection, kp).methods.initRecord({ lineBps, label: fixed(PRACTICE_LABEL, 64), eventId: fixed(`practice-r${opts.round}`, 16) }).accountsPartial({ authority: kp.publicKey, desk, call, record: recordPda(call) }).rpc();
  opts.tx(`PRACTICE ROUND ${opts.round} init_record (line ${lineBps.join("/")} bps)`, recordSignature);
  const r: Round = { kind: "practice-round", round: opts.round, label: PRACTICE_LABEL, group: market.group.toBase58(), legs: market.legs.map((l) => l.toBase58()), call: call.toBase58(), desk: PRACTICE_DESK_KEY, openedAt: now, lockTs, endTs, revealDeadline, pickSlot, pickBlockhash, publishSignature, recordSignature };
  try {
    opts.beforeSend();
    r.openMemoSignature = await sendAndConfirmTransaction(connection, new Transaction().add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(openMemo(r)) })), [kp], { commitment: "confirmed" });
    opts.tx(`PRACTICE ROUND ${opts.round} open memo (pick block ${pickSlot})`, r.openMemoSignature);
  } catch {
    /* the block is also in the reveal reasoning; the memo is a convenience */
  }
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE, `practice-round-${String(opts.round).padStart(3, "0")}-${new Date(now * 1000).toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify(r, null, 2) + "\n");
  return r;
}
