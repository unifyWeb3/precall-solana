// Five-role council. Council rebuilt for Solana during Dec 1-8, 2026.
// Four voting roles run in parallel (they are independent), then the skeptic (which sees their
// votes). One model for every role (council.config.ts COUNCIL_MODEL); outputs are Zod-validated and
// cached by llm.ts. The model only votes: gates.ts decides publication, in code.
import { z } from "zod";
import type { EvidencePacket } from "./evidence.ts";
import { VOTING_ROLES, type RoleVote, type SkepticReview, type VotingRole } from "./gates.ts";
import type { LlmClient, LlmRetry, LlmUsage } from "./llm.ts";

export const Vote = z.object({
  outcome: z.enum(["home", "draw", "away", "abstain"]),
  probability: z.number().min(0).max(1),
  rationale: z.string().max(1200),
  citations: z.array(z.string()).max(12),
});
export const Skeptic = z.object({
  counterpoints: z
    .array(
      z.object({
        text: z.string().max(600),
        severity: z.enum(["low", "medium", "high"]),
        citations: z.array(z.string()).max(8),
        addressedBy: z.array(z.enum(VOTING_ROLES)),
      }),
    )
    .max(8),
});

const ROLE_FOCUS: Record<VotingRole, string> = {
  tactical: "You are the tactical analyst. Judge how the two sides' recent results and scorelines suggest they match up, home and away.",
  stats: "You are the statistician. Start from the bookmaker's de-vigged price as the base rate and move off it only as far as the numbers in the packet justify.",
  squad: "You are the squad analyst. Judge availability, rotation and fatigue: fixture congestion from match dates, and any injury or selection news in the packet.",
  context: "You are the context analyst. Judge table stakes, head-to-head history, venue and the news cycle around both clubs.",
};

const COMMON = `You are one member of a five-role council that decides whether to publish a bonded pre-match call on a soccer match (home win, draw or away win). A wrong published call costs the desk at least half its bond, so abstaining is a good answer when the evidence is thin.
Use only the evidence packet in the user message. Cite evidence by its id in "citations"; ids not in the packet are discarded, and a vote without a valid citation is discarded. Do not invent injuries, lineups or statistics.
The bookmaker price is the market's view. "probability" is your own estimate, from 0 to 1, that your chosen outcome happens (0 when abstaining). A call is published only if the council's estimate beats the market price by a clear margin, so do not inflate it. Keep "rationale" to at most 3 sentences.`;

const SKEPTIC = `You are the skeptic. Read the four votes and find the strongest reasons the majority outcome could be wrong. Rate a counterpoint "high" only if, on its own, it should stop the call. In "addressedBy" list the roles (tactical, stats, squad, context) whose rationale already answers the point; leave it empty if none does. Give at most 5 counterpoints.`;

export function packetText(p: EvidencePacket): string {
  return [
    `Match: ${p.home} (home) v ${p.away} (away), kickoff ${p.kickoff}. Evidence fetched ${p.fetchedAt}.`,
    "Evidence packet:",
    ...p.items.map((i) => `[${i.id}] (${i.provider}) ${i.text}`),
  ].join("\n");
}

export interface RoleCall {
  role: VotingRole | "skeptic";
  ok: boolean;
  attempts: number;
  cached: boolean;
  usage: LlmUsage;
  firstTryValid: boolean;
  ms?: number;
  error?: string;
  /** Transient (503 / timeout / dropped connection) retries for this role. */
  retries: LlmRetry[];
}
export interface CouncilRun {
  provider: string;
  /** Exact model id used for every role. */
  model: string;
  eventId: string;
  ranAt: string;
  votes: Record<VotingRole, RoleVote | null>;
  skeptic: SkepticReview | null;
  calls: RoleCall[];
}

export async function runCouncil(packet: EvidencePacket, llm: LlmClient): Promise<CouncilRun> {
  const user = packetText(packet);
  const calls: RoleCall[] = [];
  const votes = {} as Record<VotingRole, RoleVote | null>;
  // Voting roles are independent (same packet, different focus), so they run concurrently.
  // Promise.all preserves VOTING_ROLES order in the results, keeping `calls` deterministic.
  const results = await Promise.all(
    VOTING_ROLES.map((role) => llm.completeJson({ system: `${COMMON}\n\n${ROLE_FOCUS[role]}`, user, schema: Vote, schemaName: "vote", label: `${packet.eventId} ${role}` })),
  );
  VOTING_ROLES.forEach((role, i) => {
    const r = results[i]!;
    votes[role] = r.value;
    calls.push({ role, ok: r.value !== null, attempts: r.attempts, cached: r.cached, usage: r.usage, firstTryValid: r.firstTryValid, ms: r.ms, retries: r.retries ?? [], ...(r.error ? { error: r.error } : {}) });
  });
  const voteText = VOTING_ROLES.map((r) => `${r}: ${JSON.stringify(votes[r])}`).join("\n");
  const s = await llm.completeJson({ system: `${COMMON}\n\n${SKEPTIC}`, user: `${user}\n\nVotes:\n${voteText}`, schema: Skeptic, schemaName: "skeptic_review", label: `${packet.eventId} skeptic` });
  calls.push({ role: "skeptic", ok: s.value !== null, attempts: s.attempts, cached: s.cached, usage: s.usage, firstTryValid: s.firstTryValid, ms: s.ms, retries: s.retries ?? [], ...(s.error ? { error: s.error } : {}) });
  return { provider: llm.provider, model: llm.model, eventId: packet.eventId, ranAt: new Date().toISOString(), votes, skeptic: s.value, calls };
}
