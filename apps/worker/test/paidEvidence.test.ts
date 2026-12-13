import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { EvidencePacket } from "../src/council/evidence.ts";
import { SpendLedger, augmentPacket, firecrawlSolanaProvider, parsePaidResults, tagsForPaidText, type PaidEvidenceProvider } from "../src/sources/paidEvidence.ts";

const packet = (): EvidencePacket => ({ eventId: "t1", kickoff: "2026-12-05T12:30:00Z", home: "Home", away: "Away", fetchedAt: "2026-12-05T08:00:00Z", fair: null, items: [], present: new Set(), providers: new Set() });
const okProvider = (over: Partial<PaidEvidenceProvider> = {}): PaidEvidenceProvider => ({
  id: "fake-search",
  maxAmountRaw: 25_200n,
  fetch: async () => ({ items: [{ title: "Star striker doubtful", url: "https://example.com/a", snippet: "injuried in training, fitness test Friday" }], transaction: "txFake123" }),
  ...over,
});
const tmpLedger = () => new SpendLedger(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "precall-ledger-")), "spend.jsonl"), 50_400n);

test("augment: disabled without a provider (no spend, packet untouched)", async () => {
  const p = packet();
  const r = await augmentPacket(p, "q", { provider: null });
  assert.equal(r.status, "disabled");
  assert.equal(p.items.length, 0);
});

test("augment: success appends tagged source-backed items and records the spend", async () => {
  const p = packet();
  const ledger = tmpLedger();
  const r = await augmentPacket(p, "Home v Away injuries", { provider: okProvider(), ledger });
  assert.equal(r.status, "success");
  assert.equal(r.added, 1);
  assert.equal(p.items[0]!.provider, "paidSearch");
  assert.ok(p.items[0]!.tags.includes("tactical_news"));
  assert.ok(p.items[0]!.tags.includes("injury_lineup"));
  assert.ok(p.providers.has("paidSearch"));
  assert.equal(ledger.spentToday(), 25_200n);
  const lines = fs.readFileSync(ledger.file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].status, "success");
  assert.equal(lines[0].transaction, "txFake123");
});

test("augment: daily cap blocks the second purchase and records the block (no bypass)", async () => {
  const ledger = tmpLedger(); // cap allows exactly two at 25200
  const slow: PaidEvidenceProvider = { id: "fake-search", maxAmountRaw: 25_200n, fetch: async () => { await new Promise((r) => setTimeout(r, 40)); return { items: [{ title: "t", url: "https://x.co", snippet: "s" }] }; } };
  const [a, b, c] = await Promise.all([
    augmentPacket(packet(), "q1", { provider: slow, ledger }),
    augmentPacket(packet(), "q2", { provider: slow, ledger }),
    augmentPacket(packet(), "q3", { provider: slow, ledger }),
  ]);
  assert.deepEqual([a.status, b.status, c.status].sort(), ["blocked", "success", "success"]);
  const statuses = fs.readFileSync(ledger.file, "utf8").trim().split("\n").map((l) => JSON.parse(l).status);
  assert.equal(statuses.filter((s) => s === "blocked").length, 1);
});

test("augment: provider failure releases the reservation so a later retry can spend", async () => {
  const ledger = tmpLedger();
  const bad = okProvider({ fetch: async () => { throw new Error("HTTP 503 from provider"); } });
  const r1 = await augmentPacket(packet(), "q", { provider: bad, ledger });
  assert.equal(r1.status, "failed");
  assert.equal(ledger.spentToday(), 0n);
  const r2 = await augmentPacket(packet(), "q", { provider: okProvider(), ledger });
  assert.equal(r2.status, "success");
  const statuses = fs.readFileSync(ledger.file, "utf8").trim().split("\n").map((l) => JSON.parse(l).status);
  assert.deepEqual(statuses, ["failed", "success"]);
});

test("tagsForPaidText + parsePaidResults", () => {
  assert.deepEqual(tagsForPaidText("manager press conference"), ["tactical_news"]);
  assert.ok(tagsForPaidText("captain suspended for the derby").includes("injury_lineup"));
  assert.ok(tagsForPaidText("match at the stadium, referee named").includes("fixture_context"));
  const items = parsePaidResults({ results: [{ title: "A", link: "https://a.co", description: "d" }, { headline: "B", url: "https://b.co", content: "c" }, { title: "", url: "" }] });
  assert.equal(items.length, 2);
  assert.throws(() => parsePaidResults({ nope: true }), /unrecognized/);
});

test("firecrawl provider maps responses through the injected fetch seam", async () => {
  const provider = firecrawlSolanaProvider({
    secretKey: new Uint8Array(64),
    fetchImpl: async (url, body) => {
      assert.match(url, /stableenrich/);
      assert.match(JSON.stringify(body), /soccer/);
      return { items: parsePaidResults({ data: [{ title: "T", url: "https://t.co", snippet: "S" }] }), transaction: "tx9" };
    },
  });
  const r = await provider.fetch("soccer news");
  assert.equal(r.items[0]!.title, "T");
  assert.equal(r.transaction, "tx9");
  assert.equal(provider.maxAmountRaw, 25_200n);
});
