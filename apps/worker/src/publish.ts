// Council -> per-desk gates -> fair-priced market -> gates again on the real market -> publish_call.
// The pick (outcome, salt, full council packet) stays in apps/worker/cache/private (gitignored)
// until lock_ts; only the commitment goes on-chain. No trade or log line names a call's outcome.
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../../../packages/sdk/idl/precall.json" with { type: "json" };
import { callPda, computeCommitment, configPda, deskPda, newSalt, reasoningHash, vaultPda, type Outcome } from "../../../packages/sdk/src/index.ts";
import { recordPda } from "../../../packages/sdk/src/pda.ts";
import { launchFairGroup, readLegPrices } from "../../../packages/sdk/src/pmAmmOps.ts";
import { buildPacket, type EvidencePacket } from "./council/evidence.ts";
import { augmentPacketFromEnv, type AugmentResult } from "./sources/paidEvidence.ts";
import { runCouncil, type CouncilRun } from "./council/council.ts";
import { DESK_GATES, FUNNEL, type DeskId } from "./council/gates.config.ts";
import { evaluateGates, OUTCOMES, type GateResult, type MarketCheck } from "./council/gates.ts";
import type { LlmClient } from "./council/llm.ts";
import { impactPts, lEffAtKickoff, POST_KICKOFF_H, requiredSeedRaw } from "./sources/liquidity.ts";
import type { Fixture } from "./funnel.ts";
import { backupRevealSecret, writeViewCopy } from "./reveal/backup.ts";
import { saveLocal, type RevealPayload } from "./reveal/secrets.ts";

const U = 1_000_000;
export const CALL_TERMS = {
  /** Bond per call: 20 mUSDC (a desk's 1,000 mUSDC covers ~50 calls; a loss forfeits >= 10). */
  bondRaw: 20 * U,
  /** Flat unlock price (approved): 1 mUSDC, a tenth of the in-app faucet drop. */
  unlockPriceRaw: 1 * U,
  /** Seed headroom over the minimum the liquidity gate needs. */
  seedHeadroom: 1.15,
};

const ROOT = path.resolve(import.meta.dirname, "../../..");
export const PRIVATE_DIR = path.join(ROOT, "apps/worker/cache/private");

export interface DeskDecision {
  desk: DeskId;
  planned: GateResult;
  final?: GateResult;
  call?: string;
  signature?: string;
  skipped?: string;
  /** init_record tx (public CallRecord with the pm-AMM line at publish). */
  recordSignature?: string;
  recordError?: string;
}
export interface PublishReport {
  fixture: Fixture;
  model: string;
  /** Paid-evidence procurement outcome for this fixture (disabled unless env-enabled). */
  paidEvidence?: AugmentResult;
  council: Pick<CouncilRun, "calls">;
  group?: string;
  marketSignatures?: string[];
  decisions: DeskDecision[];
}

function plannedMarket(packet: EvidencePacket, outcome: number | null, seedRaw: number, leadH: number): MarketCheck {
  const probs = packet.fair!.probs;
  const p = outcome === null ? Math.max(...probs) : probs[outcome]!;
  const lEff = lEffAtKickoff(seedRaw, leadH, FUNNEL.lEffPerUsdcAtDeposit);
  return { impactPtsAtKickoff: impactPts(p, lEff, 10 * U), groupDriftPts: 0, prices: probs, oddsFetchedAt: packet.fetchedAt };
}

async function realMarket(connection: Connection, mint: PublicKey, legs: PublicKey[], outcome: number, kickoffTs: number, oddsFetchedAt: string, refTradeUsdc: number): Promise<MarketCheck> {
  const legsNow = await readLegPrices(connection, mint, legs);
  const now = Date.now() / 1000;
  const leg = legsNow[outcome]!;
  // Depth at kickoff from today's depth: L_eff scales with sqrt(time to end).
  const lEffKick = leg.lEff * Math.sqrt(Math.max(leg.endTs - kickoffTs, 1) / Math.max(leg.endTs - now, 1));
  const prices = legsNow.map((l) => l.price) as [number, number, number];
  return {
    impactPtsAtKickoff: impactPts(leg.price, lEffKick, refTradeUsdc * U),
    groupDriftPts: Math.abs(prices.reduce((a, b) => a + b, 0) - 1) * 100,
    prices,
    oddsFetchedAt,
  };
}

export async function publishFixture(opts: {
  fixture: Fixture;
  summary: unknown;
  llm: LlmClient;
  connection: Connection;
  mint: PublicKey;
  keys: { resolver: Keypair; treasury: Keypair; desks: Record<DeskId, Keypair> };
  dryRun: boolean;
  log: (what: string, sig: string) => void;
}): Promise<PublishReport> {
  const { fixture, connection, mint } = opts;
  const now = new Date();
  const packet = buildPacket(fixture.eventId, opts.summary, now);
  if (!packet.fair) throw new Error(`${fixture.eventId}: no fair price`);
  // Paid search only fills gaps (missing lineups/news) and never spends on a dry run.
  const paidEvidence = opts.dryRun || (packet.present.has("lineups") && packet.present.has("leagueNews"))
    ? { status: "disabled" as const, added: 0 }
    : await augmentPacketFromEnv(packet, `${packet.home} v ${packet.away} team news injuries lineup`);
  const run = await runCouncil(packet, opts.llm);
  fs.mkdirSync(PRIVATE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(PRIVATE_DIR, `council-${fixture.eventId}-${run.ranAt.replace(/[:.]/g, "-")}.json`), JSON.stringify({ packet: { ...packet, present: [...packet.present], providers: [...packet.providers] }, run }, null, 2), { mode: 0o600 });

  const kickTs = Math.floor(Date.parse(packet.kickoff) / 1000);
  const leadH = Math.max((kickTs - now.getTime() / 1000) / 3600, 0);
  const report: PublishReport = { fixture, model: run.model, paidEvidence, council: { calls: run.calls }, decisions: [] };

  // 1) Gates against the planned market (fair prices, seed sized for the called leg).
  const wanted: { desk: DeskId; outcome: number; seedRaw: number; planned: GateResult }[] = [];
  for (const desk of Object.keys(DESK_GATES) as DeskId[]) {
    const g = DESK_GATES[desk].gates;
    const probe = evaluateGates({ packet, votes: run.votes, skeptic: run.skeptic, market: plannedMarket(packet, null, 1e15, leadH), now, gates: g });
    const outcome = probe.outcome ? OUTCOMES.indexOf(probe.outcome) : -1;
    const seedRaw = outcome >= 0 ? Math.ceil(requiredSeedRaw(packet.fair.probs[outcome]!, g.liquidity.referenceTradeUsdc * U, g.liquidity.maxImpactPtsAtKickoff, leadH, FUNNEL.lEffPerUsdcAtDeposit) * CALL_TERMS.seedHeadroom) : 0;
    const planned = evaluateGates({ packet, votes: run.votes, skeptic: run.skeptic, market: plannedMarket(packet, outcome >= 0 ? outcome : null, Math.min(seedRaw, FUNNEL.maxSeedPerLegUsdc * U), leadH), now, gates: g });
    report.decisions.push({ desk, planned });
    if (planned.pass) wanted.push({ desk, outcome, seedRaw, planned });
  }
  if (!wanted.length) return report;
  if (opts.dryRun) {
    for (const d of report.decisions) if (wanted.some((w) => w.desk === d.desk)) d.skipped = "dry run: would create market and publish";
    return report;
  }

  // 2) One fair-priced market per fixture, seeded for the most demanding called leg.
  const seedRaw = Math.min(Math.max(...wanted.map((w) => w.seedRaw)), FUNNEL.maxSeedPerLegUsdc * U);
  const market = await launchFairGroup({
    connection,
    resolver: opts.keys.resolver,
    treasury: opts.keys.treasury,
    collateralMint: mint,
    name: `${fixture.home} v ${fixture.away} 1X2`,
    endTs: kickTs + Math.round(POST_KICKOFF_H * 3600),
    targets: packet.fair.probs,
    liquidityPerLegRaw: BigInt(seedRaw),
    onStep: (step, sig) => opts.log(`market ${fixture.eventId} ${fixture.home} v ${fixture.away}: ${step}`, sig),
  });
  report.group = market.group.toBase58();
  report.marketSignatures = [...market.signatures, ...market.repriceSignatures, ...market.liquiditySignatures];

  // 3) Gates again on the real market, then publish.
  const program = (kp: Keypair): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" })); // eslint-disable-line @typescript-eslint/no-explicit-any
  // Reveal deadline = lock + the on-chain config's reveal window (set in scripts/init.ts: 24 h).
  const revealWindowSecs = Number((await program(opts.keys.treasury).account.config.fetch(configPda())).revealWindowSecs);
  for (const w of wanted) {
    const d = report.decisions.find((x) => x.desk === w.desk)!;
    const g = DESK_GATES[w.desk].gates;
    const m = await realMarket(connection, mint, market.legs, w.outcome, kickTs, packet.fetchedAt, g.liquidity.referenceTradeUsdc);
    d.final = evaluateGates({ packet, votes: run.votes, skeptic: run.skeptic, market: m, now: new Date(), gates: g });
    if (!d.final.pass) continue;
    const kp = opts.keys.desks[w.desk];
    const desk = deskPda(kp.publicKey);
    const call = callPda(desk, market.group);
    const salt = newSalt();
    const reasoning = {
      kind: "precall.call.v1",
      desk: DESK_GATES[w.desk].name,
      eventId: fixture.eventId,
      match: `${fixture.home} v ${fixture.away}`,
      kickoff: packet.kickoff,
      outcome: OUTCOMES[w.outcome],
      provider: run.provider,
      model: run.model,
      votes: run.votes,
      skeptic: run.skeptic,
      evidence: packet.items,
      fairPrice: packet.fair,
      gates: d.final,
    };
    const rsha = reasoningHash(reasoning);
    const commitment = computeCommitment(call, w.outcome as Outcome, salt, rsha);
    const revealDeadline = kickTs + revealWindowSecs;
    // Secret first, then its encrypted backups (on-chain account + JSON copy, read back and
    // decrypted), and only then the commitment: a lost secret would force a NoReveal.
    const payload: RevealPayload = { v: 1, call: call.toBase58(), desk: w.desk, deskAuthority: kp.publicKey.toBase58(), group: market.group.toBase58(), outcome: w.outcome, salt: Buffer.from(salt).toString("hex"), reasoning, reasoningSha256: Buffer.from(rsha).toString("hex"), lockTs: kickTs, revealDeadline };
    saveLocal(payload);
    await backupRevealSecret({ connection, desk: kp, group: market.group, payload, log: (what, sig) => opts.log(`desk ${DESK_GATES[w.desk].name}: ${what}`, sig) });
    // Web view copy (WEB_VIEW_KEY) so verified unlockers can read the pick before kickoff.
    await writeViewCopy({ connection, desk: kp, group: market.group, payload, log: (what, sig) => opts.log(`desk ${DESK_GATES[w.desk].name}: ${what}`, sig) });
    const sig = await program(kp)
      .methods.publishCall({
        commitment: Array.from(commitment),
        bond: new BN(CALL_TERMS.bondRaw),
        unlockPrice: new BN(CALL_TERMS.unlockPriceRaw),
        lockTs: new BN(kickTs),
        revealDeadline: new BN(revealDeadline),
        gatesBitmap: d.final.bitmap,
        confidenceBps: Math.round(d.final.confidence! * 10_000),
      })
      .accountsPartial({ authority: kp.publicKey, config: configPda(), desk, marketGroup: market.group, call, vault: vaultPda(call), usdcMint: mint, authorityToken: getAssociatedTokenAddressSync(mint, kp.publicKey) })
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
      .rpc();
    d.call = call.toBase58();
    d.signature = sig;
    opts.log(`publish_call desk ${DESK_GATES[w.desk].name} on ${fixture.home} v ${fixture.away} (commitment only)`, sig);
    // Permanent public record: the pm-AMM line (all three legs) the gates just checked. No pick.
    try {
      const fixed = (str: string, n: number) => Array.from(Buffer.concat([Buffer.from(str, "utf8").subarray(0, n), Buffer.alloc(n)]).subarray(0, n));
      const lineBps = m.prices.map((x) => Math.max(1, Math.min(9999, Math.round(x * 10_000))));
      const rs = await program(kp)
        .methods.initRecord({ lineBps, label: fixed(`${fixture.home} v ${fixture.away}`, 64), eventId: fixed(fixture.eventId, 16) })
        .accountsPartial({ authority: kp.publicKey, desk, call, record: recordPda(call) })
        .rpc();
      opts.log(`init_record desk ${DESK_GATES[w.desk].name} on ${fixture.home} v ${fixture.away} (line at publish ${lineBps.join("/")} bps)`, rs);
      d.recordSignature = rs;
    } catch (e) {
      d.recordError = (e as Error).message.slice(0, 160); // the call stands; a missing record shows in the evidence file
    }
  }
  return report;
}
