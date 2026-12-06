// Match results from three independent sources, for the resolver (user rule, 2026-12-06):
// resolve when any TWO of ESPN, LiveScore and football-data.org say the match is finished and agree
// on the full-time score (or agree it was not played -> cancel). Fewer than two agreeing: no
// resolution; the resolver retries every 5 min and raises CRITICAL as before. Every reading keeps the
// URL and the sha256 of the raw response body; both are stored next to the resolution tx.
//   1. ESPN site API summary (site.api.espn.com, fallback site.web.api.espn.com: same data).
//   2. LiveScore public app API (prod-public-api.livescore.com, keyless, unofficial; one request per
//      UTC date covers every league). Its shape is checked; a changed shape or failed request is an
//      error for that source only (logged once per tick), never a crash.
//   3. football-data.org v4 (FOOTBALL_DATA_API_KEY; PL, LaLiga, Serie A, Bundesliga, Ligue 1, UCL).
//      At most 1 request per 10 s across processes; finished-match readings are cached on disk.
// OpenLigaDB (Bundesliga, keyless) stays available for debugging but is not part of the decision.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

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
const RESULTS_DIR = path.resolve(import.meta.dirname, "../../../../run/results-cache");
export const FD_MIN_GAP_MS = 10_000;
/** 1 request per 10 s, shared by every process on this machine through a timestamp file. */
async function fdThrottle(): Promise<void> {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const f = path.join(RESULTS_DIR, "football-data.last");
  for (;;) {
    const last = Number(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : 0) || 0;
    const wait = last + FD_MIN_GAP_MS - Date.now();
    if (wait <= 0) break;
    await new Promise((r) => setTimeout(r, wait + 50));
  }
  fs.writeFileSync(f, String(Date.now()));
}
/** Same competition window within 60 s (several groups in one tick): one request. */
const fdMemo = new Map<string, { at: number; status: number; text: string }>();
const fdCacheFile = (f: FixtureRef) => path.join(RESULTS_DIR, "football-data", `${f.league}-${f.eventId}.json`);
const FINISHED: MatchState[] = ["final", "postponed", "cancelled", "abandoned"];
export async function footballDataReading(f: FixtureRef, key = process.env.FOOTBALL_DATA_API_KEY): Promise<Reading | null> {
  const comp = FD_COMP[f.league];
  if (!key || !comp) return null;
  const cached = fdCacheFile(f);
  if (fs.existsSync(cached)) return (JSON.parse(fs.readFileSync(cached, "utf8")) as { reading: Reading }).reading;
  const day = (d: number) => new Date(Date.parse(f.kickoff) + d * 86_400_000).toISOString().slice(0, 10);
  const url = `https://api.football-data.org/v4/competitions/${comp}/matches?dateFrom=${day(-1)}&dateTo=${day(1)}`;
  let hit = fdMemo.get(url);
  if (!hit || Date.now() - hit.at > 60_000) {
    await fdThrottle();
    const r = await getText(url, { "X-Auth-Token": key });
    hit = { at: Date.now(), ...r };
    fdMemo.set(url, hit);
  }
  const { status, text } = hit;
  if (status !== 200) throw new Error(`football-data.org HTTP ${status}: ${text.slice(0, 160)}`);
  const reading = footballDataParse(f, url, text);
  if (FINISHED.includes(reading.state)) {
    // Finished results do not change: keep the reading and the exact body its sha256 covers.
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, JSON.stringify({ reading, body: text }) + "\n");
  }
  return reading;
}
function footballDataParse(f: FixtureRef, url: string, text: string): Reading {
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
/** Throws "response shape changed" when the body is not the structure this parser was written for. */
export function liveScoreFind(f: FixtureRef, body: unknown): LsEvent | null {
  const stages = (body as { Stages?: unknown })?.Stages;
  if (!Array.isArray(stages)) throw new Error("LiveScore response shape changed: no Stages array");
  for (const st of stages as { Events?: unknown }[]) {
    if (st?.Events === undefined) continue;
    if (!Array.isArray(st.Events)) throw new Error("LiveScore response shape changed: Events is not an array");
    for (const e of st.Events as LsEvent[]) {
      if (!e || !Array.isArray(e.T1) || !Array.isArray(e.T2) || e.Esd === undefined) continue;
      if (isFixture(f, lsIso(e.Esd), e.T1[0]?.Nm ?? "", e.T2[0]?.Nm ?? "")) {
        if (typeof e.Eps !== "string" || typeof e.T1[0]?.Nm !== "string") throw new Error("LiveScore response shape changed: event without Eps / team name");
        if ((e.Tr1 !== undefined && !/^\d*$/.test(String(e.Tr1))) || (e.Tr2 !== undefined && !/^\d*$/.test(String(e.Tr2)))) throw new Error("LiveScore response shape changed: score is not a number");
        return e;
      }
    }
  }
  return null;
}
/** One request per UTC date within 60 s (it covers every league), errors included. */
const lsMemo = new Map<string, { at: number; text?: string; err?: string }>();
export async function liveScoreReading(f: FixtureRef): Promise<Reading | null> {
  const day = new Date(f.kickoff).toISOString().slice(0, 10).replace(/-/g, "");
  const url = `https://prod-public-api.livescore.com/v1/api/app/date/soccer/${day}/0?MD=1`;
  let hit = lsMemo.get(url);
  if (!hit || Date.now() - hit.at > 60_000) {
    try {
      const { status, text } = await getText(url, { "user-agent": "Mozilla/5.0" });
      hit = status === 200 ? { at: Date.now(), text } : { at: Date.now(), err: `LiveScore HTTP ${status}` };
    } catch (e) {
      hit = { at: Date.now(), err: `LiveScore request failed: ${(e as Error).message.slice(0, 120)}` };
    }
    lsMemo.set(url, hit);
  }
  if (hit.err) throw new Error(hit.err);
  const text = hit.text!;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("LiveScore response shape changed: body is not JSON");
  }
  const e = liveScoreFind(f, body);
  const base = { source: "livescore" as const, url, sha256: sha(text), fetchedAt: new Date().toISOString() };
  if (!e) return { ...base, state: "unknown", home: null, away: null, detail: "fixture not found in response" };
  const n = (x: string | undefined) => (x === undefined || x === "" ? null : Number(x));
  return { ...base, state: liveScoreState(e.Eps ?? ""), home: n(e.Tr1), away: n(e.Tr2), names: [e.T1[0]!.Nm, e.T2[0]!.Nm], detail: `Eps ${e.Eps} Eid ${e.Eid}` };
}

export type Source = "espn" | "livescore" | "football-data";
export const SOURCES: Source[] = ["espn", "livescore", "football-data"];
export interface SourceError {
  source: Source;
  error: string;
}
/** All three sources; a failing source becomes an error entry, never an exception. */
export async function allReadings(f: FixtureRef): Promise<{ readings: Reading[]; errors: SourceError[] }> {
  const fns: [Source, () => Promise<Reading | null>][] = [
    ["espn", () => espnReading(f)],
    ["livescore", () => liveScoreReading(f)],
    ["football-data", () => footballDataReading(f)],
  ];
  const readings: Reading[] = [];
  const errors: SourceError[] = [];
  for (const [source, fn] of fns) {
    try {
      const r = await fn();
      if (r) readings.push(r);
      else errors.push({ source, error: source === "football-data" && !process.env.FOOTBALL_DATA_API_KEY ? "FOOTBALL_DATA_API_KEY not set" : "league not covered" });
    } catch (e) {
      errors.push({ source, error: (e as Error).message.slice(0, 200) });
    }
  }
  return { readings, errors };
}

// ---- decision ----
export type Decision =
  | { kind: "resolve"; leg: 0 | 1 | 2; reason: string; agreed: Source[] }
  | { kind: "cancel"; reason: string; agreed: Source[] } // pm-AMM cancel_group_market -> group winning_leg 255 -> call Void
  | { kind: "wait"; reason: string }
  | { kind: "critical"; reason: string };

/** 1X2 leg from a score: 0 home, 1 draw, 2 away (the group's leg order). */
export const legFromScore = (h: number, a: number): 0 | 1 | 2 => (h > a ? 0 : h === a ? 1 : 2);
const NOT_PLAYED: MatchState[] = ["postponed", "cancelled", "abandoned"];
/** Earliest time a result is looked at: kickoff + 105 min (2 x 45 + half time); then the sources decide. */
export const RESULT_EARLIEST_SECS = 105 * 60;
/** Only one source finished and no second one agreeing for this long: CRITICAL (keep retrying). */
export const SECOND_SOURCE_GRACE_SECS = 30 * 60;
const show = (r: Reading) => `${r.source} ${r.state}${r.home !== null ? ` ${r.home}-${r.away}` : ""}`;
/** What a finished reading says, as a comparable key: "2-1", "not-played", or null (no verdict). */
function verdict(r: Reading): string | null {
  if (NOT_PLAYED.includes(r.state)) return "not-played";
  if (r.state === "final" && r.home !== null && r.away !== null && Number.isInteger(r.home) && Number.isInteger(r.away)) return `${r.home}-${r.away}`;
  return null;
}

export function decide(opts: { readings: Reading[]; firstFinalSeenAt: number | null; now: number; kickoffTs: number }): Decision {
  const { readings, now } = opts;
  if (now < opts.kickoffTs + RESULT_EARLIEST_SECS) return { kind: "wait", reason: "before kickoff + 105 min" };
  const all = readings.map(show).join(", ") || "no source answered";
  const groups = new Map<string, Reading[]>();
  for (const r of readings) {
    const v = verdict(r);
    if (v) groups.set(v, [...(groups.get(v) ?? []), r]);
  }
  const best = [...groups.entries()].sort((x, y) => y[1].length - x[1].length)[0];
  if (best && best[1].length >= 2) {
    const agreed = best[1].map((r) => r.source as Source);
    const dissent = readings.filter((r) => !best[1].includes(r) && verdict(r) !== null);
    const tail = `${agreed.join(" + ")} agree${dissent.length ? `; ${dissent.map(show).join(", ")} disagrees` : ""}`;
    if (best[0] === "not-played") return { kind: "cancel", reason: `not played (${tail})`, agreed };
    const [h, a] = best[0].split("-").map(Number) as [number, number];
    return { kind: "resolve", leg: legFromScore(h, a), reason: `final ${best[0]} (${tail})`, agreed };
  }
  const finished = [...groups.values()].flat();
  if (finished.length >= 2) return { kind: "critical", reason: `fewer than two sources agree: ${all}` };
  const late = opts.firstFinalSeenAt !== null && now - opts.firstFinalSeenAt >= SECOND_SOURCE_GRACE_SECS;
  if (finished.length === 1) return late ? { kind: "critical", reason: `only one source finished for 30+ min: ${all}` } : { kind: "wait", reason: `one source finished, waiting for a second: ${all}` };
  return { kind: "wait", reason: `not finished: ${all}` };
}

/** Compact on-chain memo for a resolution (resolver-signed, next to the resolution tx). */
export function resultMemo(group: string, leg: number | null, agreed: Source[], readings: Pick<Reading, "source" | "state" | "home" | "away" | "sha256">[]): string {
  const parts = readings.map((r) => `${r.source}=${r.state}${r.home !== null ? `:${r.home}-${r.away}` : ""}:${r.sha256}`);
  return `precall-result v1 group=${group} leg=${leg ?? 255} agreed=${agreed.join("+")} ${parts.join(" ")}`;
}
