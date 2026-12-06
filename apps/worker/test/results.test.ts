// Resolution rule (user, 2026-12-06): resolve when any two of ESPN, LiveScore and football-data.org
// say finished and agree on the score (or agree it was not played -> cancel, leg 255 -> Void).
// Fewer than two agreeing: no resolution; CRITICAL when finished sources disagree, or when only one
// source has finished for 30 min; the resolver retries every 5 min.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, espnState, footballDataState, legFromScore, liveScoreFind, liveScoreState, lsIso, resultMemo, sameTeam, SECOND_SOURCE_GRACE_SECS, type Reading } from "../src/results/sources.ts";
import { backoffSecs } from "../src/crank/settle.ts";

const kickoffTs = 1_800_000_000;
const late = kickoffTs + 3 * 3600;
const r = (source: Reading["source"], state: Reading["state"], home: number | null, away: number | null): Reading => ({ source, url: "u", sha256: "h", fetchedAt: "t", state, home, away, detail: "" });
const at = (readings: Reading[], now = late, firstFinalSeenAt: number | null = late) => decide({ readings, firstFinalSeenAt, now, kickoffTs });

test("all three agree -> resolve the right leg, all three listed", () => {
  const d = at([r("espn", "final", 1, 0), r("livescore", "final", 1, 0), r("football-data", "final", 1, 0)]);
  assert.equal(d.kind, "resolve");
  assert.deepEqual(d.kind === "resolve" && [d.leg, d.agreed], [0, ["espn", "livescore", "football-data"]]);
  assert.equal((at([r("espn", "final", 1, 3), r("football-data", "final", 1, 3)]) as { leg: number }).leg, 2);
  assert.equal((at([r("livescore", "final", 2, 2), r("football-data", "final", 2, 2)]) as { leg: number }).leg, 1);
});
test("any two agree, the third disagrees or is missing -> resolve with the two, dissent recorded", () => {
  const d = at([r("espn", "final", 2, 1), r("livescore", "final", 2, 2), r("football-data", "final", 2, 1)]);
  assert.equal(d.kind, "resolve");
  assert.deepEqual(d.kind === "resolve" && [d.leg, d.agreed], [0, ["espn", "football-data"]]);
  assert.match(d.reason, /livescore final 2-2 disagrees/);
  const e = at([r("livescore", "final", 0, 1), r("football-data", "final", 0, 1)]); // ESPN down
  assert.deepEqual(e.kind === "resolve" && e.agreed, ["livescore", "football-data"]);
});
test("fewer than two agree -> never resolve", () => {
  assert.equal(at([r("espn", "final", 1, 0), r("livescore", "final", 1, 1), r("football-data", "final", 0, 0)]).kind, "critical");
  assert.equal(at([r("espn", "final", 1, 0), r("football-data", "final", 1, 1)]).kind, "critical");
  assert.equal(at([r("espn", "final", 1, 0), r("livescore", "live", 1, 0)], late + 60, late).kind, "wait");
  assert.equal(at([r("espn", "final", 1, 0), r("livescore", "live", 1, 0)], late + SECOND_SOURCE_GRACE_SECS, late).kind, "critical");
  assert.equal(at([r("espn", "final", 1, 0)], late + SECOND_SOURCE_GRACE_SECS, late).kind, "critical");
  assert.equal(at([]).kind, "wait");
  assert.equal(at([r("espn", "final", null, null), r("livescore", "final", null, null)], late + SECOND_SOURCE_GRACE_SECS).kind, "wait"); // final without score is no verdict
  assert.equal(at([r("espn", "final", 1, 0), r("livescore", "final", 1, 0)], kickoffTs + 3600, null).kind, "wait"); // before kickoff + 105 min
});
test("not played: two agree -> cancel; not played vs a score -> no resolution", () => {
  assert.equal(at([r("espn", "postponed", null, null), r("football-data", "postponed", null, null)]).kind, "cancel");
  assert.equal(at([r("espn", "abandoned", 1, 0), r("livescore", "cancelled", null, null), r("football-data", "final", 1, 0)]).kind, "cancel");
  assert.equal(at([r("espn", "postponed", null, null), r("football-data", "final", 1, 0)]).kind, "critical");
});
test("result memo carries agreed sources and every hash", () => {
  const m = resultMemo("G", 0, ["espn", "football-data"], [{ source: "espn", state: "final", home: 2, away: 1, sha256: "a".repeat(64) }, { source: "livescore", state: "final", home: 2, away: 2, sha256: "b".repeat(64) }, { source: "football-data", state: "final", home: 2, away: 1, sha256: "c".repeat(64) }]);
  assert.equal(m, `precall-result v1 group=G leg=0 agreed=espn+football-data espn=final:2-1:${"a".repeat(64)} livescore=final:2-2:${"b".repeat(64)} football-data=final:2-1:${"c".repeat(64)}`);
  assert.ok(Buffer.byteLength(resultMemo("9".repeat(44), 255, ["espn", "livescore", "football-data"], ["espn", "livescore", "football-data"].map((s) => ({ source: s as Reading["source"], state: "postponed" as const, home: 10, away: 10, sha256: "f".repeat(64) })))) < 600);
});
test("source status mapping and team matching", () => {
  assert.equal(espnState("STATUS_FULL_TIME", true), "final");
  assert.equal(espnState("STATUS_POSTPONED", false), "postponed");
  assert.equal(espnState("STATUS_ABANDONED", false), "abandoned");
  assert.equal(espnState("STATUS_SECOND_HALF", false), "live");
  assert.equal(footballDataState("FINISHED"), "final");
  assert.equal(footballDataState("POSTPONED"), "postponed");
  assert.equal(legFromScore(0, 0), 1);
  assert.ok(sameTeam("Bayern Munich", "FC Bayern München"));
  assert.ok(sameTeam("FC Cologne", "1. FC Köln"));
  assert.ok(sameTeam("Mainz", "1. FSV Mainz 05"));
  assert.ok(sameTeam("Tottenham Hotspur", "Tottenham Hotspur FC"));
  assert.ok(!sameTeam("Bayern Munich", "Borussia Dortmund"));
  assert.ok(!sameTeam("RB Leipzig", "1. FSV Mainz 05"));
});
test("crank backoff 1, 2, 4 ... capped at 15 min", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(backoffSecs), [60, 120, 240, 480, 900, 900]);
});

test("LiveScore: a changed response shape is an error, not a crash or a wrong match", () => {
  const f = { league: "ita.1", eventId: "1", home: "Lazio", away: "Atalanta", kickoff: "2026-12-06T14:00:00Z" };
  assert.throws(() => liveScoreFind(f, { stages: [] }), /shape changed: no Stages/);
  assert.throws(() => liveScoreFind(f, null), /shape changed/);
  assert.throws(() => liveScoreFind(f, { Stages: [{ Events: {} }] }), /Events is not an array/);
  const ev = { Eid: "9", Esd: 20261206140000, T1: [{ Nm: "Lazio" }], T2: [{ Nm: "Atalanta" }], Tr1: "2", Tr2: "1" };
  assert.throws(() => liveScoreFind(f, { Stages: [{ Events: [ev] }] }), /without Eps/);
  assert.throws(() => liveScoreFind(f, { Stages: [{ Events: [{ ...ev, Eps: "FT", Tr1: "two" }] }] }), /score is not a number/);
  assert.equal(liveScoreFind(f, { Stages: [{ Events: [{ ...ev, Eps: "FT" }] }] })?.Eid, "9");
  assert.equal(liveScoreFind(f, { Stages: [{}, { Events: [{ junk: 1 }] }] }), null); // malformed events are skipped
});

test("LiveScore: only FT is final; finds the fixture by teams and kickoff, not by another match", () => {
  assert.equal(liveScoreState("FT"), "final");
  assert.equal(liveScoreState("AET"), "unknown"); // never final in a league
  assert.equal(liveScoreState("Postp."), "postponed");
  assert.equal(liveScoreState("Canc."), "cancelled");
  assert.equal(liveScoreState("Abd."), "abandoned");
  assert.equal(liveScoreState("NS"), "scheduled");
  assert.equal(liveScoreState("67'"), "live");
  assert.equal(liveScoreState("HT"), "live");
  assert.equal(lsIso(20261205140000), "2026-12-05T14:00:00Z");
  const body = { Stages: [{ Events: [
    { Eid: "1", Eps: "FT", Esd: 20261205170000, Tr1: "4", Tr2: "4", T1: [{ Nm: "Frosinone" }], T2: [{ Nm: "Inter" }] },
    { Eid: "2", Eps: "FT", Esd: 20261205140000, Tr1: "2", Tr2: "0", T1: [{ Nm: "Monza" }], T2: [{ Nm: "Como 1907" }] },
  ] }] };
  const f = { league: "ita.1", eventId: "x", home: "Monza", away: "Como", kickoff: "2026-12-05T14:00Z" };
  assert.equal(liveScoreFind(f, body)?.Eid, "2");
  assert.equal(liveScoreFind({ ...f, kickoff: "2026-12-06T14:00Z" }, body), null); // a day off: not this fixture
});
