// Resolution rule (user, 2026-12-05): resolve only when ESPN and a second independent source both
// say finished and agree on the score; disagreement or a missing source for 30 min is CRITICAL;
// postponed/abandoned by both = cancel (leg 255 -> Void).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, espnState, footballDataState, legFromScore, liveScoreFind, liveScoreState, lsIso, sameTeam, SECOND_SOURCE_GRACE_SECS, type Reading } from "../src/results/sources.ts";
import { backoffSecs } from "../src/crank/settle.ts";

const kickoffTs = 1_800_000_000;
const late = kickoffTs + 3 * 3600;
const r = (source: Reading["source"], state: Reading["state"], home: number | null, away: number | null): Reading => ({ source, url: "u", sha256: "h", fetchedAt: "t", state, home, away, detail: "" });

test("both final and agree -> resolve the right leg", () => {
  assert.deepEqual(decide({ espn: r("espn", "final", 1, 0), second: r("openligadb", "final", 1, 0), firstFinalSeenAt: late, now: late, kickoffTs }), { kind: "resolve", leg: 0, reason: "final 1-0 (espn + openligadb)" });
  assert.equal((decide({ espn: r("espn", "final", 1, 3), second: r("football-data", "final", 1, 3), firstFinalSeenAt: late, now: late, kickoffTs }) as { leg: number }).leg, 2);
  assert.equal((decide({ espn: r("espn", "final", 2, 2), second: r("football-data", "final", 2, 2), firstFinalSeenAt: late, now: late, kickoffTs }) as { leg: number }).leg, 1);
});
test("score disagreement -> critical, never resolve", () => {
  assert.equal(decide({ espn: r("espn", "final", 1, 0), second: r("football-data", "final", 1, 1), firstFinalSeenAt: late, now: late, kickoffTs }).kind, "critical");
});
test("one source missing: wait, then critical after 30 min", () => {
  assert.equal(decide({ espn: r("espn", "final", 1, 0), second: null, firstFinalSeenAt: late, now: late + 60, kickoffTs }).kind, "wait");
  assert.equal(decide({ espn: r("espn", "final", 1, 0), second: r("openligadb", "live", 1, 0), firstFinalSeenAt: late, now: late + SECOND_SOURCE_GRACE_SECS, kickoffTs }).kind, "critical");
});
test("before kickoff + 105 min nothing is looked at", () => {
  assert.equal(decide({ espn: r("espn", "final", 1, 0), second: r("openligadb", "final", 1, 0), firstFinalSeenAt: null, now: kickoffTs + 3600, kickoffTs }).kind, "wait");
});
test("postponed / abandoned by both -> cancel; only one says so -> critical", () => {
  assert.equal(decide({ espn: r("espn", "postponed", null, null), second: r("football-data", "postponed", null, null), firstFinalSeenAt: late, now: late, kickoffTs }).kind, "cancel");
  assert.equal(decide({ espn: r("espn", "abandoned", 1, 0), second: r("football-data", "cancelled", null, null), firstFinalSeenAt: late, now: late, kickoffTs }).kind, "cancel");
  assert.equal(decide({ espn: r("espn", "postponed", null, null), second: r("football-data", "final", 1, 0), firstFinalSeenAt: late, now: late, kickoffTs }).kind, "critical");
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
