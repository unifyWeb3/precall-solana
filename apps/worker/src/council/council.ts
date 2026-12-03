// Five-role council. Council rebuilt for Solana during Dec 1-8, 2026.
// Four voting roles run in parallel on the same evidence packet; the skeptic runs last and sees
// their votes. Each role is one Messages API call with a Zod structured output. The model never
// decides publication: gates.ts does, in code.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { EvidencePacket } from "./evidence.ts";
import { VOTING_ROLES, type RoleVote, type SkepticReview, type VotingRole } from "./gates.ts";

export const COUNCIL_MODEL = "claude-opus-5-5";
const EFFORT = "medium" as const; // explicit: Opus 5.5's default; raise only if measured to help

const Vote = z.object({
  outcome: z.enum(["home", "draw", "away", "abstain"]),
  probability: z.number().describe("Your probability, 0 to 1, that the chosen outcome happens. 0 when abstaining."),
  rationale: z.string().describe("At most 3 sentences."),
  citations: z.array(z.string()).describe("Ids of the evidence items your vote rests on."),
});
const Skeptic = z.object({
  counterpoints: z.array(
    z.object({
      text: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      citations: z.array(z.string()),
      addressedBy: z.array(z.enum(VOTING_ROLES)).describe("Roles whose rationale already answers this point; empty if none."),
    }),
  ),
});

const ROLE_FOCUS: Record<VotingRole, string> = {
  tactical: "You are the tactical analyst. Judge how the two sides' recent results and scorelines suggest they match up, home and away.",
  stats: "You are the statistician. Start from the bookmaker's de-vigged price as the base rate and move off it only as far as the numbers in the packet justify.",
  squad: "You are the squad analyst. Judge availability, rotation and fatigue: fixture congestion from match dates, and any injury or selection news in the packet.",
  context: "You are the context analyst. Judge table stakes, head-to-head history, venue and the news cycle around both clubs.",
};

const COMMON = `You are one member of a five-role council that decides whether to publish a bonded pre-match call on a soccer match (home win, draw or away win). A wrong published call costs the desk at least half its bond, so abstaining is a good answer when the evidence is thin.
Use only the evidence packet in the user message. Cite evidence by its id; ids not in the packet are discarded, and a vote without a valid citation is discarded. Do not invent injuries, lineups or statistics.
The bookmaker price is the market's view. Your probability is your own estimate; a call is only published if the council's estimate beats the market price by a clear margin, so do not inflate it.`;

function packetText(p: EvidencePacket): string {
  return [
    `Match: ${p.home} (home) v ${p.away} (away), kickoff ${p.kickoff}. Evidence fetched ${p.fetchedAt}.`,
    "Evidence packet:",
    ...p.items.map((i) => `[${i.id}] (${i.provider}) ${i.text}`),
  ].join("\n");
}

export function councilClient(): Anthropic {
  // Credentials come only from this project's .env (build brief): never a profile elsewhere on the machine.
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set in precall-solana/.env; the council cannot run");
  return new Anthropic({ apiKey });
}

async function ask<T extends z.ZodType>(client: Anthropic, system: string, user: string, schema: T): Promise<z.infer<T> | null> {
  const res = await client.beta.messages.parse({
    model: COUNCIL_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return null; // counts as no vote
  return (res.parsed_output as z.infer<T> | null) ?? null;
}

export interface CouncilRun {
  model: string;
  votes: Record<VotingRole, RoleVote | null>;
  skeptic: SkepticReview | null;
}

export async function runCouncil(packet: EvidencePacket, client = councilClient()): Promise<CouncilRun> {
  const user = packetText(packet);
  const results = await Promise.all(
    VOTING_ROLES.map((role) => ask(client, `${COMMON}\n\n${ROLE_FOCUS[role]}`, user, Vote).catch(() => null)),
  );
  const votes = Object.fromEntries(VOTING_ROLES.map((r, i) => [r, results[i] ?? null])) as Record<VotingRole, RoleVote | null>;
  const voteText = VOTING_ROLES.map((r) => `${r}: ${JSON.stringify(votes[r])}`).join("\n");
  const skeptic = await ask(
    client,
    `${COMMON}\n\nYou are the skeptic. Read the four votes and find the strongest reasons the majority outcome could be wrong. Rate a counterpoint "high" only if, on its own, it should stop the call. For each counterpoint list the roles whose rationale already answers it.`,
    `${user}\n\nVotes:\n${voteText}`,
    Skeptic,
  ).catch(() => null);
  return { model: COUNCIL_MODEL, votes, skeptic };
}
