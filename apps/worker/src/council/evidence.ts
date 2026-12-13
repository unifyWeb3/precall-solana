// Evidence packet: a flat list of short, citable items built from one ESPN match summary.
// Every council vote must cite item ids from this packet (gates.config.ts evidence.*).
import { fairPriceFromEspnSummary, type FairPrice } from "../sources/fairPrice.ts";

/** What an evidence item is about, for role routing in gates.ts. Derived from `kind` at build time. */
export type EvidenceTag = "form_stats" | "injury_lineup" | "fixture_context" | "head_to_head" | "standings" | "tactical_news" | "market_odds";

export interface EvidenceItem {
  id: string;
  /** "social" is reserved for future social feeds: gates never let it back an injury/lineup claim.
   *  "paidSearch" is budgeted web search bought over x402 (sources/paidEvidence.ts); source-backed. */
  provider: "ESPN" | "DraftKings" | "social" | "paidSearch";
  kind: "bookmakerOdds" | "lastFiveBothTeams" | "standings" | "headToHead" | "leagueNews" | "lineups" | "venue";
  tags: EvidenceTag[];
  text: string;
}

const TAGS_BY_KIND: Record<EvidenceItem["kind"], EvidenceTag[]> = {
  bookmakerOdds: ["market_odds"],
  lastFiveBothTeams: ["form_stats"],
  standings: ["standings"],
  headToHead: ["head_to_head"],
  leagueNews: ["tactical_news"],
  lineups: ["injury_lineup"],
  venue: ["fixture_context"],
};

export interface EvidencePacket {
  eventId: string;
  kickoff: string; // ISO
  home: string;
  away: string;
  fetchedAt: string; // ISO
  fair: FairPrice | null;
  items: EvidenceItem[];
  /** Fields from gates.config.ts evidence.requiredFields that are present. */
  present: Set<EvidenceItem["kind"]>;
  providers: Set<EvidenceItem["provider"]>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildPacket(eventId: string, summary: any, fetchedAt = new Date()): EvidencePacket {
  const comp = summary?.header?.competitions?.[0];
  const side = (ha: string) => comp?.competitors?.find((c: any) => c.homeAway === ha)?.team;
  const homeT = side("home");
  const awayT = side("away");
  if (!comp?.date || !homeT || !awayT) throw new Error(`summary ${eventId}: no fixture header`);
  const items: EvidenceItem[] = [];
  const push = (it: Omit<EvidenceItem, "tags">) => items.push({ ...it, tags: TAGS_BY_KIND[it.kind], text: it.text.slice(0, 400) });

  const fair = fairPriceFromEspnSummary(summary);
  if (fair) {
    const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
    push({
      id: "odds",
      provider: "DraftKings",
      kind: "bookmakerOdds",
      text: `De-vigged 1X2: ${homeT.displayName} ${pct(fair.probs[0])}, draw ${pct(fair.probs[1])}, ${awayT.displayName} ${pct(fair.probs[2])} (margin ${pct(fair.overround)}).`,
    });
  }

  for (const block of summary?.lastFiveGames ?? []) {
    const team = block?.team;
    const who = String(team?.id) === String(homeT.id) ? "home" : String(team?.id) === String(awayT.id) ? "away" : null;
    if (!who) continue;
    (block.events ?? []).slice(0, 5).forEach((e: any, i: number) => {
      push({
        id: `form.${who}.${i + 1}`,
        provider: "ESPN",
        kind: "lastFiveBothTeams",
        text: `${team.displayName} ${e.gameResult ?? "?"} ${e.score ?? ""} ${e.atVs ?? ""} ${e.opponent?.displayName ?? "?"} (${String(e.gameDate ?? "").slice(0, 10)}, ${e.leagueAbbreviation ?? e.leagueName ?? ""})`,
      });
    });
  }

  for (const g of summary?.standings?.groups ?? []) {
    (g?.standings?.entries ?? []).forEach((s: any, idx: number) => {
      if (![String(homeT.id), String(awayT.id)].includes(String(s.id))) return;
      const st = Object.fromEntries((s.stats ?? []).map((x: any) => [x.name, x.displayValue]));
      const who = String(s.id) === String(homeT.id) ? "home" : "away";
      push({
        id: `table.${who}`,
        provider: "ESPN",
        kind: "standings",
        text: `${s.team}: position ${st.rank ?? idx + 1}, P${st.gamesPlayed ?? "?"} W${st.wins ?? "?"} D${st.ties ?? "?"} L${st.losses ?? "?"}, GD ${st.pointDifferential ?? "?"}, ${st.points ?? "?"} pts`,
      });
    });
  }

  const h2h = (summary?.seasonseries ?? []).find((s: any) => s.type === "head-to-head");
  if (h2h) push({ id: "h2h", provider: "ESPN", kind: "headToHead", text: `${h2h.title}: ${h2h.summary} (${h2h.shortSummary ?? ""})` });

  const cutoff = fetchedAt.getTime() - 72 * 3600_000;
  (summary?.news?.articles ?? [])
    .filter((a: any) => Date.parse(a.published ?? "") >= cutoff)
    .slice(0, 6)
    .forEach((a: any, i: number) =>
      push({ id: `news.${i + 1}`, provider: "ESPN", kind: "leagueNews", text: `${String(a.published).slice(0, 16)} ${a.headline}: ${a.description ?? ""}` }),
    );

  const hasLineups = (summary?.rosters ?? []).some((r: any) => (r?.roster ?? []).some((p: any) => p?.starter));
  if (hasLineups) {
    for (const r of summary.rosters) {
      const xi = (r.roster ?? []).filter((p: any) => p.starter).map((p: any) => p.athlete?.displayName).filter(Boolean);
      const who = r.homeAway === "home" ? "home" : "away";
      push({ id: `xi.${who}`, provider: "ESPN", kind: "lineups", text: `${r.team?.displayName} XI: ${xi.join(", ")}` });
    }
  }
  if (summary?.gameInfo?.venue?.fullName) push({ id: "venue", provider: "ESPN", kind: "venue", text: `Venue: ${summary.gameInfo.venue.fullName}` });

  return {
    eventId,
    kickoff: new Date(comp.date).toISOString(),
    home: homeT.displayName,
    away: awayT.displayName,
    fetchedAt: fetchedAt.toISOString(),
    fair,
    items,
    present: new Set(items.map((i) => i.kind)),
    providers: new Set(items.map((i) => i.provider)),
  };
}
