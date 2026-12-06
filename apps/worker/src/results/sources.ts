// Match results from two independent sources, for the resolver (user rule, 2026-12-05):
// resolve only when ESPN and a second, independent source both say the match is finished and
// agree on the score. Every reading keeps the URL and the sha256 of the raw response body, which
// are stored next to the resolution tx.
//   1. ESPN site API summary (site.api.espn.com, fallback site.web.api.espn.com: same data).
//   2. football-data.org v4 (FOOTBALL_DATA_API_KEY; PL, LaLiga, Serie A, Bundesliga, Ligue 1, UCL)
//      -- research/DOSSIER.md section H. Anonymous requests return no matches, so it needs the key.
//   3. OpenLigaDB (api.openligadb.de, keyless, community-run, Bundesliga only): the second source
//      for ger.1 matches when no football-data key is set.
//   4. LiveScore public app API (prod-public-api.livescore.com, keyless, unofficial; one request per
//      UTC date covers every league): the second source for other leagues when no football-data key
//      is set. Probed 2026-12-06 against 19 finished Dec 5 matches in five leagues: scores matched ESPN.
import crypto from "node:crypto";

export type MatchState = "scheduled" | "live" | "final" | "postponed" | "cancelled" | "abandoned" | "suspended" | "unknown";
export interface Reading {
  source: "espn" | "football-data" | "openligadb" | "livescore";
  url: string;
  sha256: string;
  fetchedAt: string;
  state: MatchState;
  /** Full-time goals (90 min + stoppage; league matches have no extra time). */
  home: number | null;
  away: number | null;
  /** Names as the source spells them, for the record. */
  names?: [string, string];
  detail: string;
}
export interface FixtureRef {
  league: string; // ESPN slug, e.g. ger.1
  eventId: string; // ESPN id
  home: string;
  away: string;
  kickoff: string; // ISO
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const TIMEOUT_MS = 30_000;
async function getText(url: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  const r = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { status: r.status, text: await r.text() };
}

// ---- ESPN ----
const ESPN_HOSTS = ["https://site.api.espn.com", "https://site.web.api.espn.com"];
export function espnState(name: string, completed: boolean): MatchState {
  if (/POSTPONED/.test(name)) return "postponed";
  if (/CANCEL/.test(name)) return "cancelled";
  if (/ABANDON/.test(name)) return "abandoned";
  if (/SUSPEND|DELAY/.test(name)) return "suspended";
  if (completed || /FULL_TIME|FINAL/.test(name)) return "final";
  if (/SCHEDULED|PRE/.test(name)) return "scheduled";
  if (/IN_PROGRESS|HALFTIME|FIRST_HALF|SECOND_HALF|LIVE/.test(name)) return "live";
  return "unknown";
}
export async function espnReading(f: FixtureRef): Promise<Reading> {
  const errs: string[] = [];
  for (const host of ESPN_HOSTS) {
    const url = `${host}/apis/site/v2/sports/soccer/${f.league}/summary?event=${f.eventId}`;
    try {
      const { status, text } = await getText(url);
      if (status !== 200) throw new Error(`HTTP ${status}`);
      const j = JSON.parse(text);
      const c = j?.header?.competitions?.[0];
      const st = c?.status?.type ?? {};
      const h = c?.competitors?.find((x: { homeAway: string }) => x.homeAway === "home");
      const a = c?.competitors?.find((x: { homeAway: string }) => x.homeAway === "away");
      const state = espnState(String(st.name ?? ""), Boolean(st.completed));
      const num = (x: unknown) => (x === undefined || x === null || x === "" ? null : Number(x));
      return { source: "espn", url, sha256: sha(text), fetchedAt: new Date().toISOString(), state, home: num(h?.score), away: num(a?.score), names: [h?.team?.displayName ?? "?", a?.team?.displayName ?? "?"], detail: String(st.name ?? "") };
    } catch (e) {
      errs.push(`${host}: ${(e as Error).message}`);
    }
  }
  throw new Error(`ESPN: ${errs.join("; ")}`);
}

// ---- team-name matching across sources ----
const ALIAS: Record<string, string> = { munchen: "munich", koln: "cologne", nurnberg: "nuremberg", inter: "internazionale", psg: "paris", hsv: "hamburg", spurs: "tottenham", wolves: "wolverhampton", man: "manchester", atletico: "atletico" };
const STOP = new Set(["fc", "sc", "sv", "cf", "ac", "as", "us", "ssc", "afc", "rc", "rcd", "ud", "cd", "ca", "sd", "vfb", "vfl", "tsg", "fsv", "bv", "bsc", "club", "de", "di", "the", "real", "and", "1", "04", "05", "07", "09", "1899", "1846", "1848", "1900", "1910"]);
export function tokens(name: string): Set<string> {
  return new Set(
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1 && !STOP.has(t))
      .map((t) => ALIAS[t] ?? t),
  );
}
export function sameTeam(a: string, b: string): boolean {
  const ta = tokens(a);
  for (const t of tokens(b)) if (ta.has(t) || [...ta].some((x) => x.length >= 5 && t.length >= 5 && (x.startsWith(t) || t.startsWith(x)))) return true;
  return false;
}
/** A candidate is the fixture if it kicks off within 3 h of ESPN's time and both teams match. */
function isFixture(f: FixtureRef, kickoffIso: string, home: string, away: string): boolean {
  return Math.abs(Date.parse(kickoffIso) - Date.parse(f.kickoff)) <= 3 * 3_600_000 && sameTeam(f.home, home) && sameTeam(f.away, away);
}

// ---- football-data.org ----
const FD_COMP: Record<string, string> = { "eng.1": "PL", "esp.1": "PD", "ita.1": "SA", "ger.1": "BL1", "fra.1": "FL1", "uefa.champions": "CL" };
export function footballDataState(s: string): MatchState {
  return ({ FINISHED: "final", AWARDED: "final", POSTPONED: "postponed", CANCELLED: "cancelled", SUSPENDED: "suspended", IN_PLAY: "live", PAUSED: "live", LIVE: "live", SCHEDULED: "scheduled", TIMED: "scheduled" } as Record<string, MatchState>)[s] ?? "unknown";
}
export async function footballDataReading(f: FixtureRef, key = process.env.FOOTBALL_DATA_API_KEY): Promise<Reading | null> {
  const comp = FD_COMP[f.league];
  if (!key || !comp) return null;
  const day = (d: number) => new Date(Date.parse(f.kickoff) + d * 86_400_000).toISOString().slice(0, 10);
  const url = `https://api.football-data.org/v4/competitions/${comp}/matches?dateFrom=${day(-1)}&dateTo=${day(1)}`;
  const { status, text } = await getText(url, { "X-Auth-Token": key });
  if (status !== 200) throw new Error(`football-data.org HTTP ${status}: ${text.slice(0, 160)}`);
  const j = JSON.parse(text) as { matches?: { utcDate: string; status: string; homeTeam: { name: string; shortName?: string }; awayTeam: { name: string; shortName?: string }; score: { fullTime: { home: number | null; away: number | null }; regularTime?: { home: number | null; away: number | null } } }[] };
  const m = (j.matches ?? []).find((x) => isFixture(f, x.utcDate, `${x.homeTeam.name} ${x.homeTeam.shortName ?? ""}`, `${x.awayTeam.name} ${x.awayTeam.shortName ?? ""}`));
  if (!m) return { source: "football-data", url, sha256: sha(text), fetchedAt: new Date().toISOString(), state: "unknown", home: null, away: null, detail: "fixture not found in response" };
  const ft = m.score.regularTime ?? m.score.fullTime; // 90-minute score (regularTime exists only after extra time)
  return { source: "football-data", url, sha256: sha(text), fetchedAt: new Date().toISOString(), state: footballDataState(m.status), home: ft.home, away: ft.away, names: [m.homeTeam.name, m.awayTeam.name], detail: m.status };
}

// ---- OpenLigaDB (Bundesliga) ----
export async function openLigaDbReading(f: FixtureRef): Promise<Reading | null> {
  if (f.league !== "ger.1") return null;
  const d = new Date(f.kickoff);
  const season = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  const url = `https://api.openligadb.de/getmatchdata/bl1/${season}`;
  const { status, text } = await getText(url);
  if (status !== 200) throw new Error(`OpenLigaDB HTTP ${status}`);
  const all = JSON.parse(text) as { matchDateTimeUTC: string; matchIsFinished: boolean; team1: { teamName: string; shortName?: string }; team2: { teamName: string; shortName?: string }; matchResults: { resultTypeID: number; resultName: string; pointsTeam1: number; pointsTeam2: number }[] }[];
  const m = all.find((x) => isFixture(f, x.matchDateTimeUTC, `${x.team1.teamName} ${x.team1.shortName ?? ""}`, `${x.team2.teamName} ${x.team2.shortName ?? ""}`));
  if (!m) return { source: "openligadb", url, sha256: sha(text), fetchedAt: new Date().toISOString(), state: "unknown", home: null, away: null, detail: "fixture not found in response" };
  const end = m.matchResults.find((r) => r.resultTypeID === 2 || r.resultName === "Endergebnis");
  // OpenLigaDB has no postponed flag; a finished flag with an Endergebnis is a final result.
  const state: MatchState = m.matchIsFinished && end ? "final" : Date.parse(m.matchDateTimeUTC) > Date.now() ? "scheduled" : "live";
  return { source: "openligadb", url, sha256: sha(text), fetchedAt: new Date().toISOString(), state, home: end?.pointsTeam1 ?? null, away: end?.pointsTeam2 ?? null, names: [m.team1.teamName, m.team2.teamName], detail: m.matchIsFinished ? "matchIsFinished" : "not finished" };
}

// ---- LiveScore (all leagues, keyless) ----
export function liveScoreState(eps: string): MatchState {
  const e = eps.trim();
  if (e === "FT") return "final"; // league matches: 90 min + stoppage (AET / AP never happen in a league)
  if (/^Postp/i.test(e)) return "postponed";
  if (/^Canc/i.test(e)) return "cancelled";
  if (/^Abd|^Aband/i.test(e)) return "abandoned";
  if (/^Susp|^Int/i.test(e)) return "suspended";
  if (e === "NS" || e === "") return "scheduled";
  if (/^\d+'|^\d+\+\d+'|^HT$|^Live/i.test(e)) return "live";
  return "unknown"; // AET, AP, anything new: never treated as final
}
interface LsEvent { Eid: string; Eps: string; Esd: number | string; Tr1?: string; Tr2?: string; T1: { Nm: string }[]; T2: { Nm: string }[] }
/** LiveScore start "20261205123000" (UTC with the /0 offset path) -> ISO. */
export const lsIso = (esd: number | string) => {
  const s = String(esd);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:00Z`;
};
export function liveScoreFind(f: FixtureRef, body: { Stages?: { Events?: LsEvent[] }[] }): LsEvent | null {
  for (const st of body.Stages ?? []) for (const e of st.Events ?? []) if (isFixture(f, lsIso(e.Esd), e.T1?.[0]?.Nm ?? "", e.T2?.[0]?.Nm ?? "")) return e;
  return null;
}
export async function liveScoreReading(f: FixtureRef): Promise<Reading | null> {
  const day = new Date(f.kickoff).toISOString().slice(0, 10).replace(/-/g, "");
  const url = `https://prod-public-api.livescore.com/v1/api/app/date/soccer/${day}/0?MD=1`;
  const { status, text } = await getText(url, { "user-agent": "Mozilla/5.0" });
  if (status !== 200) throw new Error(`LiveScore HTTP ${status}`);
  const e = liveScoreFind(f, JSON.parse(text));
  const base = { source: "livescore" as const, url, sha256: sha(text), fetchedAt: new Date().toISOString() };
  if (!e) return { ...base, state: "unknown", home: null, away: null, detail: "fixture not found in response" };
  const n = (x: string | undefined) => (x === undefined || x === "" ? null : Number(x));
  return { ...base, state: liveScoreState(e.Eps ?? ""), home: n(e.Tr1), away: n(e.Tr2), names: [e.T1[0]!.Nm, e.T2[0]!.Nm], detail: `Eps ${e.Eps} Eid ${e.Eid}` };
}

/** The independent second source: football-data.org if keyed, else OpenLigaDB (ger.1), else LiveScore. */
export async function secondReading(f: FixtureRef): Promise<Reading | null> {
  return (await footballDataReading(f)) ?? (await openLigaDbReading(f)) ?? (await liveScoreReading(f));
}
export const hasSecondSource = (_f: FixtureRef) => true; // LiveScore covers every league we publish on

// ---- decision ----
export type Decision =
  | { kind: "resolve"; leg: 0 | 1 | 2; reason: string }
  | { kind: "cancel"; reason: string } // pm-AMM cancel_group_market -> group winning_leg 255 -> call Void
  | { kind: "wait"; reason: string }
  | { kind: "critical"; reason: string };

/** 1X2 leg from a score: 0 home, 1 draw, 2 away (the group's leg order). */
export const legFromScore = (h: number, a: number): 0 | 1 | 2 => (h > a ? 0 : h === a ? 1 : 2);
const NOT_PLAYED: MatchState[] = ["postponed", "cancelled", "abandoned"];
/** Earliest time a result is looked at: kickoff + 105 min (2 x 45 + half time); then the sources decide. */
export const RESULT_EARLIEST_SECS = 105 * 60;
/** One source final and the other missing / not final for this long: CRITICAL (keep retrying). */
export const SECOND_SOURCE_GRACE_SECS = 30 * 60;

export function decide(opts: { espn: Reading | null; second: Reading | null; firstFinalSeenAt: number | null; now: number; kickoffTs: number }): Decision {
  const { espn, second, now } = opts;
  if (now < opts.kickoffTs + RESULT_EARLIEST_SECS) return { kind: "wait", reason: "before kickoff + 105 min" };
  const done = (r: Reading | null) => r !== null && (r.state === "final" || NOT_PLAYED.includes(r.state));
  const late = opts.firstFinalSeenAt !== null && now - opts.firstFinalSeenAt >= SECOND_SOURCE_GRACE_SECS;
  if (!done(espn) && !done(second)) return { kind: "wait", reason: `not finished (espn ${espn?.state ?? "missing"}, second ${second?.state ?? "missing"})` };
  if (!done(espn) || !done(second)) {
    const why = `one source finished, the other not (espn ${espn?.state ?? "missing"}, ${second?.source ?? "second source"} ${second?.state ?? "missing"})`;
    return late ? { kind: "critical", reason: `${why} for 30+ min` } : { kind: "wait", reason: why };
  }
  const e = espn!;
  const s = second!;
  if (NOT_PLAYED.includes(e.state) || NOT_PLAYED.includes(s.state)) {
    if (NOT_PLAYED.includes(e.state) && NOT_PLAYED.includes(s.state)) return { kind: "cancel", reason: `not played: espn ${e.state}, ${s.source} ${s.state}` };
    return { kind: "critical", reason: `sources disagree: espn ${e.state} ${e.home}-${e.away}, ${s.source} ${s.state} ${s.home}-${s.away}` };
  }
  if (e.home === null || e.away === null || s.home === null || s.away === null) return { kind: "critical", reason: "final without a score" };
  if (e.home !== s.home || e.away !== s.away) return { kind: "critical", reason: `sources disagree on the score: espn ${e.home}-${e.away}, ${s.source} ${s.home}-${s.away}` };
  return { kind: "resolve", leg: legFromScore(e.home, e.away), reason: `final ${e.home}-${e.away} (espn + ${s.source})` };
}
