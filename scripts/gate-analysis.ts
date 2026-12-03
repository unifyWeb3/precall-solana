// Data behind the council gate thresholds (apps/worker/src/council/gates.config.ts).
// 1) Fixture side: ESPN summaries for the 58 fixtures Dec 3-8 (research/evidence/espn_fixtures_dec3-8.json):
//    which evidence fields exist, DraftKings 1X2 odds, overround, favourite strength.
// 2) pm-AMM side: every devnet Market account (decoded with @pm-amm/sdk): seed depth and durations.
// Writes research/evidence/gate-analysis.json. ESPN responses are cached in apps/worker/cache/espn.
import fs from "node:fs";
import path from "node:path";
import { PmAmmClient } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import { withRpc } from "./rpc.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const CACHE = path.join(ROOT, "apps/worker/cache/espn");
const OUT = path.join(ROOT, "research/evidence/gate-analysis.json");
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
fs.mkdirSync(CACHE, { recursive: true });

type Fixture = [string, string, string, string, string, string, string, string, boolean];
const fixtures = JSON.parse(fs.readFileSync(path.join(ROOT, "research/evidence/espn_fixtures_dec3-8.json"), "utf8")) as Fixture[];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function summary(league: string, id: string): Promise<any | null> {
  const file = path.join(CACHE, `summary-${id}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/summary?event=${id}`);
  await sleep(1000);
  if (!res.ok) return null;
  const body = await res.text();
  fs.writeFileSync(file, body);
  return JSON.parse(body);
}

const implied = (ml: number) => (ml > 0 ? 100 / (ml + 100) : -ml / (-ml + 100));
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]! : NaN;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;

const rows: Record<string, unknown>[] = [];
for (const [kickoff, league, id, home, away] of fixtures) {
  const d = await summary(league, id);
  const pc = d?.pickcenter?.[0];
  const ml = [pc?.homeTeamOdds?.moneyLine, pc?.drawOdds?.moneyLine, pc?.awayTeamOdds?.moneyLine].map(Number);
  const hasOdds = ml.every((x) => Number.isFinite(x) && x !== 0);
  const raw = hasOdds ? ml.map(implied) : null;
  const overround = raw ? raw.reduce((a, b) => a + b, 0) - 1 : null;
  const fair = raw ? raw.map((p) => p / (1 + overround!)) : null;
  const newest = (d?.news?.articles ?? []).map((a: any) => Date.parse(a.published)).filter(Number.isFinite);
  rows.push({
    id, league, kickoff, home, away,
    summary: !!d,
    hasOdds,
    overround: overround === null ? null : r3(overround),
    favFair: fair ? r3(Math.max(...fair)) : null,
    drawFair: fair ? r3(fair[1]!) : null,
    form: (d?.lastFiveGames ?? []).filter((t: any) => (t.events ?? []).length >= 5).length === 2,
    standings: !!d?.standings?.groups?.length,
    news: newest.length,
    newsAgeH: newest.length ? r3((Date.parse(kickoff) - Math.max(...newest)) / 3.6e6) : null,
    rosters: (d?.rosters ?? []).some((r: any) => (r.roster ?? []).length > 0),
  });
}

const withOdds = rows.filter((r) => r.hasOdds);
const share = (k: string) => r3(rows.filter((r) => r[k]).length / rows.length);
const kick = fixtures.map((f) => Date.parse(f[0])).sort((a, b) => a - b);
const fixtureStats = {
  fixtures: rows.length,
  share: { summary: share("summary"), odds: share("hasOdds"), form: share("form"), standings: share("standings"), rosters: share("rosters") },
  shareWithNews: r3(rows.filter((r) => (r.news as number) > 0).length / rows.length),
  overround: { p10: q(withOdds.map((r) => r.overround as number), 0.1), median: q(withOdds.map((r) => r.overround as number), 0.5), p90: q(withOdds.map((r) => r.overround as number), 0.9) },
  favouriteFairProb: { p10: q(withOdds.map((r) => r.favFair as number), 0.1), median: q(withOdds.map((r) => r.favFair as number), 0.5), p90: q(withOdds.map((r) => r.favFair as number), 0.9), max: Math.max(...withOdds.map((r) => r.favFair as number)) },
  drawFairProb: { p10: q(withOdds.map((r) => r.drawFair as number), 0.1), median: q(withOdds.map((r) => r.drawFair as number), 0.5), p90: q(withOdds.map((r) => r.drawFair as number), 0.9) },
  minGapBetweenKickoffsMin: Math.min(...kick.slice(1).map((t, i) => (t - kick[i]!) / 60000)),
};

// pm-AMM devnet markets (skip with PM=0 when the RPC is rate-limited)
let pmStats: Record<string, unknown> = { skipped: true };
if (process.env.PM !== "0") {
const client = PmAmmClient.readOnly(await withRpc(async (c) => c), PM_AMM, MINT);
const all = (await (client.accounts.market as any).all()) as { publicKey: PublicKey; account: any }[];
const num = (x: any) => Number(x?.toString?.() ?? x);
const now = Date.now() / 1000;
const mk = all.map(({ account: a }) => ({
  durationH: (num(a.endTs) - num(a.startTs)) / 3600,
  open: !a.resolved && num(a.endTs) > now,
  deposited: num(a.totalLpShares) > 0,
  initialPriceBps: num(a.initialPriceBps),
}));
const durations = mk.map((m) => m.durationH).filter((x) => x > 0);
pmStats = {
  markets: mk.length,
  open: mk.filter((m) => m.open).length,
  withLiquidity: mk.filter((m) => m.deposited).length,
  durationH: { p10: r3(q(durations, 0.1)), median: r3(q(durations, 0.5)), p90: r3(q(durations, 0.9)) },
  // L_eff = L0 * sqrt(T - t) (pm_math.rs:334): depth left at kickoff when the market ends 2.5 h after kickoff.
  depthAtKickoffVsCreation: Object.fromEntries([6, 12, 24, 48, 72].map((leadH) => [`created${leadH}hBefore`, r3(Math.sqrt(2.5 / (leadH + 2.5)))])),
  // and at kickoff + 15 min, when the treasury withdraws.
  depthAtWithdrawVsKickoff: r3(Math.sqrt(2.25 / 2.5)),
};
}

const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
if ((pmStats as { skipped?: boolean }).skipped && prev.pmStats) pmStats = prev.pmStats;
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), fixtureStats, pmStats, rows }, null, 2) + "\n");
console.log(JSON.stringify({ fixtureStats, pmStats }, null, 2));
