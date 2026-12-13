// Deterministic gate evaluation. The model only votes; code decides whether a call is published.
import { GATE_BITS, GATES, type GateConfig } from "./gates.config.ts";
import type { EvidencePacket } from "./evidence.ts";

export const OUTCOMES = ["home", "draw", "away"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const VOTING_ROLES = ["tactical", "stats", "squad", "context"] as const;
export type VotingRole = (typeof VOTING_ROLES)[number];

export interface RoleVote {
  outcome: Outcome | "abstain";
  /** The role's probability that `outcome` happens, 0..1. */
  probability: number;
  rationale: string;
  citations: string[];
}
export interface SkepticReview {
  counterpoints: { text: string; severity: "low" | "medium" | "high"; citations: string[]; addressedBy: string[] }[];
}

export interface MarketCheck {
  /** Price move (points) a reference 10 mUSDC tail causes on the called leg at kickoff. */
  impactPtsAtKickoff: number;
  /** |sum of the three leg prices - 100|, in points. */
  groupDriftPts: number;
  /** Market price of each outcome (0..1) at evaluation time. */
  prices: [number, number, number];
  oddsFetchedAt: string;
}

export interface GateResult {
  pass: boolean;
  bitmap: number;
  outcome: Outcome | null;
  confidence: number | null;
  edgePts: number | null;
  reasons: string[]; // why each failing gate failed; empty when pass
}

export function evaluateGates(p: {
  packet: EvidencePacket;
  votes: Record<VotingRole, RoleVote | null>; // null = refused/failed call
  skeptic: SkepticReview | null;
  market: MarketCheck;
  now: Date;
  /** Desk policy; defaults to Sharp (the original thresholds). */
  gates?: GateConfig;
}): GateResult {
  const G: GateConfig = p.gates ?? (GATES as GateConfig);
  const reasons: string[] = [];
  const { packet, market, now } = p;
  const ids = new Set(packet.items.map((i) => i.id));
  const byId = new Map(packet.items.map((i) => [i.id, i]));
  const tagsOf = (cites: string[]) => new Set(cites.flatMap((id) => byId.get(id)?.tags ?? []));
  let bitmap = 0;

  // Timing
  const leadMin = (Date.parse(packet.kickoff) - now.getTime()) / 60_000;
  const oddsAgeMin = (now.getTime() - Date.parse(market.oddsFetchedAt)) / 60_000;
  const evidenceAgeH = (now.getTime() - Date.parse(packet.fetchedAt)) / 3_600_000;
  const t = G.timing;
  if (leadMin < t.minLeadMin) reasons.push(`timing: ${leadMin.toFixed(0)} min to kickoff < ${t.minLeadMin}`);
  else if (leadMin > t.maxLeadH * 60) reasons.push(`timing: ${(leadMin / 60).toFixed(1)} h to kickoff > ${t.maxLeadH} h`);
  else if (oddsAgeMin > t.maxOddsAgeMin) reasons.push(`timing: odds ${oddsAgeMin.toFixed(0)} min old > ${t.maxOddsAgeMin}`);
  else if (evidenceAgeH > t.maxEvidenceAgeH) reasons.push(`timing: evidence ${evidenceAgeH.toFixed(1)} h old > ${t.maxEvidenceAgeH}`);
  else bitmap |= GATE_BITS.timing;

  // Liquidity
  const l = G.liquidity;
  if (!(market.impactPtsAtKickoff <= l.maxImpactPtsAtKickoff)) reasons.push(`liquidity: ${l.referenceTradeUsdc} mUSDC tail moves ${market.impactPtsAtKickoff.toFixed(1)} pts > ${l.maxImpactPtsAtKickoff}`);
  else if (!(market.groupDriftPts <= l.maxGroupDriftPts)) reasons.push(`liquidity: leg prices drift ${market.groupDriftPts.toFixed(1)} pts > ${l.maxGroupDriftPts}`);
  else bitmap |= GATE_BITS.liquidity;

  // Evidence
  const e = G.evidence;
  const valid = VOTING_ROLES.map((role) => {
    const v = p.votes[role];
    if (!v || v.outcome === "abstain") return null;
    const cites = [...new Set(v.citations.filter((c) => ids.has(c)))];
    if (cites.length < e.minCitationsPerVote) return null; // uncited vote is discarded
    if (!(v.probability > 0 && v.probability < 1)) return null;
    // Role routing: the vote must actually cite evidence of the kind its role judges.
    const need: readonly string[] = e.roleRequiredTags[role] ?? [];
    if (need.length && !need.some((t) => tagsOf(cites).has(t as never))) return null;
    // Source-backed rule: a social post can never back an injury/lineup claim.
    if (cites.some((id) => { const it = byId.get(id); return it?.provider === "social" && it.tags.includes("injury_lineup"); })) return null;
    return { role, outcome: v.outcome, probability: v.probability, cites };
  }).filter((x): x is NonNullable<typeof x> => x !== null);
  const tally = OUTCOMES.map((o) => valid.filter((v) => v.outcome === o));
  const best = tally.reduce((a, b) => (b.length > a.length ? b : a));
  const outcome = best.length ? best[0]!.outcome : null;
  const distinct = new Set(best.flatMap((v) => v.cites));
  const formBoth = packet.items.some((i) => i.id.startsWith("form.home.")) && packet.items.some((i) => i.id.startsWith("form.away."));
  const missing = e.requiredFields.filter((f) => (f === "lastFiveBothTeams" ? !formBoth : !packet.present.has(f as EvidencePacket["items"][number]["kind"])));
  const unaddressedHigh = (p.skeptic?.counterpoints ?? []).filter(
    (c) => c.severity === "high" && !c.addressedBy.some((r) => best.some((v) => v.role === r)),
  );
  const packetTags = new Set(packet.items.flatMap((i) => i.tags ?? []));
  const missingTags = e.requiredTags.filter((t) => !packetTags.has(t));
  if (missingTags.length) reasons.push(`evidence: missing tags ${missingTags.join(", ")}`);
  else if (missing.length) reasons.push(`evidence: missing ${missing.join(", ")}`);
  else if (packet.providers.size < e.minProviders) reasons.push(`evidence: ${packet.providers.size} provider(s) < ${e.minProviders}`);
  else if (best.length < e.minAgreeingRoles) reasons.push(`evidence: ${best.length} of 4 roles agree < ${e.minAgreeingRoles}`);
  else if (distinct.size < e.minDistinctCitations) reasons.push(`evidence: ${distinct.size} distinct citations < ${e.minDistinctCitations}`);
  else if (!p.skeptic) reasons.push("evidence: skeptic review missing");
  else if (e.skepticVeto && unaddressedHigh.length) reasons.push(`evidence: skeptic veto (${unaddressedHigh.map((c) => c.text.slice(0, 80)).join(" | ")})`);
  else bitmap |= GATE_BITS.evidence;

  // Confidence: mean probability of the agreeing roles vs the market price of that outcome.
  const c = G.confidence;
  let confidence: number | null = null;
  let edgePts: number | null = null;
  if (outcome && best.length) {
    confidence = best.reduce((s, v) => s + v.probability, 0) / best.length;
    edgePts = (confidence - market.prices[OUTCOMES.indexOf(outcome)]!) * 100;
    if (confidence < c.minConfidence) reasons.push(`confidence: ${(confidence * 100).toFixed(1)}% < ${c.minConfidence * 100}%`);
    else if (confidence > c.maxConfidence) reasons.push(`confidence: ${(confidence * 100).toFixed(1)}% > ${c.maxConfidence * 100}% (overconfident)`);
    else if (edgePts < c.minEdgePts) reasons.push(`confidence: edge ${edgePts.toFixed(1)} pts < ${c.minEdgePts}`);
    else bitmap |= GATE_BITS.confidence;
  } else reasons.push("confidence: no outcome");

  const all = GATE_BITS.timing | GATE_BITS.liquidity | GATE_BITS.evidence | GATE_BITS.confidence;
  return { pass: bitmap === all, bitmap, outcome, confidence, edgePts, reasons };
}
