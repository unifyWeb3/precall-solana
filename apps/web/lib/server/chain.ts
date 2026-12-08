// Server-only chain reads. The RPC URL (with its API key) never leaves the server.
import "server-only";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "@precall/sdk/idl/precall.json" with { type: "json" };
import { readLegPrices } from "@precall/sdk/src/pmAmmOps.ts";
import { ALL_DESKS, DESKS, PM_AMM_PROGRAM_ID, HEARTBEAT_KEY, PRACTICE_DESK, RESOLVER, TREASURY, USDC_MINT, deskPda, recordPda } from "../config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function rpcUrl(): string {
  // The web app's own RPC endpoint and key, separate from the worker's RPC_URLS (user, 2026-12-08).
  const u = process.env.WEB_RPC_URL;
  if (!u) throw new Error("WEB_RPC_URL is not set (the web app's own RPC; the worker uses RPC_URLS)");
  return u;
}
let conn: Connection | null = null;
export function connection(): Connection {
  conn ??= new Connection(rpcUrl(), { commitment: "confirmed" });
  return conn;
}
export function program(): Any {
  return new Program(idl as never, new AnchorProvider(connection(), new Wallet(Keypair.generate()), { commitment: "confirmed" }));
}

export type Result = "none" | "win" | "loss" | "noReveal" | "void";
const RESULTS: Result[] = ["none", "win", "loss", "noReveal", "void"];
const str = (b: number[] | Uint8Array) => Buffer.from(b).toString("utf8").replace(/\0+$/, "");

export interface CallView {
  call: string;
  deskId: string;
  deskName: string;
  group: string;
  label: string;
  eventId: string | null;
  lockTs: number;
  revealDeadline: number | null;
  bond: number; // raw mUSDC
  unlockPrice: number;
  confidenceBps: number;
  gatesBitmap: number | null;
  revealed: boolean;
  revealedOutcome: number | null;
  resolvedOutcome: number | null; // 255 = cancelled
  result: Result;
  unlockCount: number;
  closed: boolean;
  /** pm-AMM prices (home/draw/away, 0..1) at publish, from the permanent CallRecord. */
  line: [number, number, number] | null;
  publishedTs: number | null;
  recordFinalized: boolean;
}

function fromRecord(r: Any, key: string, deskId: string, deskName: string): CallView {
  return {
    call: key,
    deskId,
    deskName,
    group: r.marketGroup.toBase58(),
    label: str(r.label),
    eventId: str(r.eventId) || null,
    lockTs: Number(r.kickoffTs),
    revealDeadline: null,
    bond: Number(r.bond),
    unlockPrice: Number(r.unlockPrice),
    confidenceBps: r.confidenceBps,
    gatesBitmap: null,
    revealed: r.revealedOutcome !== 255,
    revealedOutcome: r.revealedOutcome === 255 ? null : r.revealedOutcome,
    resolvedOutcome: r.resolvedOutcome === 255 && !r.finalized ? null : r.resolvedOutcome,
    result: RESULTS[r.result] ?? "none",
    unlockCount: r.unlockCount,
    closed: true,
    line: r.lineBps.map((x: number) => x / 10_000) as [number, number, number],
    publishedTs: Number(r.publishedTs),
    recordFinalized: r.finalized,
  };
}

/** Every call of the live desks: open Call accounts merged with permanent CallRecords. */
/** Live calls; with `all`, also rehearsal / test-market / practice calls (for traction bookkeeping). */
export async function listCalls(opts: { all?: boolean } = {}): Promise<CallView[]> {
  const p = program();
  const out = new Map<string, CallView>();
  const pm = PmAmmClient.readOnly(connection(), PM_AMM_PROGRAM_ID, USDC_MINT);
  for (const d of opts.all ? ALL_DESKS : DESKS) {
    const desk = deskPda(d.authority).toBase58();
    const [calls, records] = await Promise.all([p.account.call.all([{ memcmp: { offset: 8, bytes: desk } }]), p.account.callRecord.all([{ memcmp: { offset: 8 + 32, bytes: desk } }])]);
    for (const r of records) out.set(r.account.call.toBase58(), fromRecord(r.account, r.account.call.toBase58(), d.id, d.name));
    for (const c of calls) {
      const a = c.account;
      const key = c.publicKey.toBase58();
      const rec = out.get(key);
      out.set(key, {
        call: key,
        deskId: d.id,
        deskName: d.name,
        group: a.marketGroup.toBase58(),
        label: rec?.label ?? "",
        eventId: rec?.eventId ?? null,
        lockTs: Number(a.lockTs),
        revealDeadline: Number(a.revealDeadline),
        bond: Number(a.bond),
        unlockPrice: Number(a.unlockPrice),
        confidenceBps: a.confidenceBps,
        gatesBitmap: a.gatesBitmap,
        revealed: a.revealed,
        revealedOutcome: a.revealed ? a.revealedOutcome : null,
        resolvedOutcome: Number(a.resolutionSeenTs) > 0 ? a.resolvedOutcome : null,
        result: (Object.keys(a.result)[0] as Result) ?? "none",
        unlockCount: a.unlockCount,
        closed: false,
        line: rec?.line ?? null,
        publishedTs: rec?.publishedTs ?? null,
        recordFinalized: rec?.recordFinalized ?? false,
      });
    }
  }
  // Calls without a record: name from the pm-AMM group ("Home v Away 1X2").
  for (const v of out.values()) {
    if (v.label) continue;
    try {
      const g: Any = await pm.accounts.groupMarket.fetch(new PublicKey(v.group));
      v.label = str(g.name).replace(/ 1X2$/, "");
    } catch {
      v.label = "Match";
    }
  }
  return [...out.values()].filter((v) => opts.all || !/^REHEARSAL|TEST MARKET|^Practice/i.test(v.label)).sort((a, b) => a.lockTs - b.lockTs);
}

export async function getCall(id: string): Promise<CallView | null> {
  let key: PublicKey;
  try {
    key = new PublicKey(id);
  } catch {
    return null;
  }
  const all = await listCalls({ all: true });
  return all.find((c) => c.call === key.toBase58()) ?? null;
}

export interface MarketView {
  legs: string[];
  prices: [number, number, number] | null;
  endTs: number;
  resolved: boolean;
  winningLeg: number | null;
}
export async function getMarket(group: string): Promise<MarketView | null> {
  const pm = PmAmmClient.readOnly(connection(), PM_AMM_PROGRAM_ID, USDC_MINT);
  const g: Any = await pm.accounts.groupMarket.fetchNullable(new PublicKey(group));
  if (!g) return null;
  const legs: PublicKey[] = g.legs.slice(0, g.legCount);
  let prices: [number, number, number] | null = null;
  try {
    const ps = (await readLegPrices(connection(), USDC_MINT, legs)).map((l) => l.price);
    // With liquidity withdrawn the curve has no price: report none rather than NaN.
    prices = ps.length === 3 && ps.every((x) => Number.isFinite(x)) ? (ps as [number, number, number]) : null;
  } catch {
    prices = null;
  }
  return { legs: legs.map((l) => l.toBase58()), prices, endTs: Number(g.endTs.toString()), resolved: g.resolved, winningLeg: g.resolved ? g.winningLeg : null };
}

export interface DeskView {
  id: string;
  name: string;
  policy: string;
  authority: string;
  calls: number;
  wins: number;
  losses: number;
  voids: number;
  totalBonded: number;
  totalSlashed: number;
  brierBps: number | null;
  brierN: number;
}
export async function listDesks(): Promise<DeskView[]> {
  const p = program();
  return Promise.all(
    DESKS.map(async (d) => {
      const a: Any = await p.account.desk.fetchNullable(deskPda(d.authority));
      return {
        id: d.id,
        name: d.name,
        policy: d.policy,
        authority: d.authority.toBase58(),
        calls: a ? a.calls : 0,
        wins: a ? a.wins : 0,
        losses: a ? a.losses : 0,
        voids: a ? a.voids : 0,
        totalBonded: a ? Number(a.totalBonded) : 0,
        totalSlashed: a ? Number(a.totalSlashed) : 0,
        brierBps: a && a.brierN > 0 ? Number(a.brierSumBps) / a.brierN : null,
        brierN: a ? a.brierN : 0,
      };
    }),
  );
}

export { recordPda };

/** The resolver's result memo for a pm-AMM group: which sources agreed, each reading and its response hash. */
export interface ResultMemo {
  signature: string;
  leg: number;
  agreed: string[];
  readings: { source: string; state: string; score: string | null; sha256: string }[];
}
export async function getResultMemo(group: string): Promise<ResultMemo | null> {
  const sigs = await connection().getSignaturesForAddress(RESOLVER, { limit: 1000 }, "confirmed");
  for (const s of sigs) {
    if (s.err || !s.memo || !s.memo.includes(`precall-result v1 group=${group} `)) continue;
    const text = s.memo.slice(s.memo.indexOf("precall-result"));
    const leg = /leg=(\d+)/.exec(text);
    const agreed = /agreed=([\w+-]+)/.exec(text);
    const readings = [...text.matchAll(/(espn|livescore|football-data)=(\w+)(?::(\d+-\d+))?:([0-9a-f]{64})/g)].map((m) => ({ source: m[1]!, state: m[2]!, score: m[3] ?? null, sha256: m[4]! }));
    if (!leg || !agreed) continue;
    return { signature: s.signature, leg: Number(leg[1]), agreed: agreed[1]!.split("+"), readings };
  }
  return null;
}

/** Prices just before trading closed: the treasury's "precall-close" memo, sent right before the withdraw. */
export async function getClosingPrices(group: string): Promise<{ prices: [number, number, number]; ts: number; signature: string } | null> {
  const sigs = await connection().getSignaturesForAddress(TREASURY, { limit: 1000 }, "confirmed");
  for (const s of sigs) {
    if (s.err || !s.memo) continue;
    const m = new RegExp(`precall-close v1 group=${group} p=(\\d+),(\\d+),(\\d+) t=(\\d+)`).exec(s.memo);
    if (m) return { prices: [Number(m[1]) / 10_000, Number(m[2]) / 10_000, Number(m[3]) / 10_000], ts: Number(m[4]), signature: s.signature };
  }
  return null;
}

/** The worker's latest public heartbeat memo (dedicated heartbeat key, every 10 min): when it last ran, on chain. */
export async function getHeartbeat(): Promise<{ tick: number; at: number; signature: string } | null> {
  const sigs = await connection().getSignaturesForAddress(HEARTBEAT_KEY, { limit: 20 }, "confirmed");
  for (const s of sigs) {
    const m = !s.err && s.memo ? /precall-heartbeat v1 tick=(\d+) at=(\S+)/.exec(s.memo) : null;
    if (m) return { tick: Number(m[1]), at: s.blockTime ?? Math.floor(Date.parse(m[2]!) / 1000), signature: s.signature };
  }
  return null;
}

/** Practice round rule data, read from public memos: the pick block (practice desk's open memo) and, once
 *  resolved, the result block (resolver's memo). Anyone can recompute both from the block hashes. */
export async function getPracticeRound(call: string, group: string): Promise<{ round: number; pickSlot: number; pickBlock: string; openSig: string; result: { slot: number; block: string; leg: number; sig: string } | null } | null> {
  const [desk, res] = await Promise.all([connection().getSignaturesForAddress(PRACTICE_DESK.authority, { limit: 300 }, "confirmed"), connection().getSignaturesForAddress(RESOLVER, { limit: 300 }, "confirmed")]);
  let open: { round: number; pickSlot: number; pickBlock: string; openSig: string } | null = null;
  for (const s of desk) {
    const m = !s.err && s.memo ? new RegExp(`precall-practice v1 round=(\\d+) call=${call} pick_slot=(\\d+) pick_block=(\\w+)`).exec(s.memo) : null;
    if (m) {
      open = { round: Number(m[1]), pickSlot: Number(m[2]), pickBlock: m[3]!, openSig: s.signature };
      break;
    }
  }
  if (!open) return null;
  let result = null;
  for (const s of res) {
    const m = !s.err && s.memo ? new RegExp(`precall-practice-result v1 group=${group} slot=(\\d+) block=(\\w+) leg=(\\d)`).exec(s.memo) : null;
    if (m) {
      result = { slot: Number(m[1]), block: m[2]!, leg: Number(m[3]), sig: s.signature };
      break;
    }
  }
  return { ...open, result };
}
