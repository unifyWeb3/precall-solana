import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { watchdogHits, writeWatchdog } from "../src/crank/reveal.ts";
import { open, pad, PLAINTEXT_LEN, seal, type RevealPayload } from "../src/reveal/secrets.ts";

process.env.REVEAL_BACKUP_KEY = Buffer.alloc(32, 7).toString("base64"); // test-only key
process.env.WEB_VIEW_KEY = Buffer.alloc(32, 9).toString("base64"); // test-only key
const payload = (reasoning: unknown, outcome = 0): RevealPayload => ({ v: 1, call: "C".repeat(43), desk: "sharp", deskAuthority: "A".repeat(43), group: "G".repeat(43), outcome, salt: "ab".repeat(32), reasoning, reasoningSha256: "cd".repeat(32), lockTs: 1, revealDeadline: 2 });

test("watchdog flags unrevealed calls within 2 h of the deadline (and past it), nothing else", () => {
  const now = 1_000_000;
  const base = { desk: "D", settled: false };
  const hits = watchdogHits(
    [
      { ...base, call: "far", revealed: false, revealDeadline: now + 3 * 3600 },
      { ...base, call: "near", revealed: false, revealDeadline: now + 3600 },
      { ...base, call: "past", revealed: false, revealDeadline: now - 600 },
      { ...base, call: "revealed", revealed: true, revealDeadline: now + 60 },
      { ...base, call: "settled", revealed: false, revealDeadline: now - 60, settled: true },
    ],
    now,
  );
  assert.deepEqual(hits.map((h) => [h.call, h.minutesLeft]), [["near", 60], ["past", -10]]);
});

test("watchdog block is rewritten in place in STATUS.md every tick", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wd-")), "STATUS.md");
  fs.writeFileSync(f, "# STATUS\n\nbody\n");
  writeWatchdog(f, [{ call: "X", desk: "D", revealDeadline: "2026-12-05T00:00:00.000Z", minutesLeft: 30 }]);
  assert.match(fs.readFileSync(f, "utf8"), /\*\*CRITICAL\*\* call X .*\(30 min left\)/);
  writeWatchdog(f, []);
  const s = fs.readFileSync(f, "utf8");
  assert.doesNotMatch(s, /CRITICAL/);
  assert.equal(s.match(/WATCHDOG:START/g)!.length, 1);
  assert.match(s, /body/);
});

test("sealed payloads: fixed length whatever the reasoning, fresh nonce, round trip, tamper fails", async () => {
  const short = await seal(payload({ a: 1 }, 0));
  const long = await seal(payload({ text: "x".repeat(5000), more: Array.from({ length: 200 }, (_, i) => `evidence ${i}`) }, 2));
  assert.equal(short.ciphertext.length, PLAINTEXT_LEN + 16);
  assert.equal(long.ciphertext.length, short.ciphertext.length);
  const again = await seal(payload({ a: 1 }, 0));
  assert.notDeepEqual(Buffer.from(again.nonce), Buffer.from(short.nonce));
  assert.equal((await open(long)).outcome, 2);
  const bad = { nonce: short.nonce, ciphertext: Uint8Array.from(short.ciphertext) };
  bad.ciphertext[100] = bad.ciphertext[100]! ^ 1;
  await assert.rejects(open(bad));
  assert.throws(() => pad(payload({ blob: Buffer.from(Array.from({ length: 20000 }, () => Math.random() * 256)).toString("base64") })), /Refusing to publish/);
});

test("view copy: sealed under WEB_VIEW_KEY only; the backup key cannot open it and vice versa", async () => {
  const p = { v: 1, call: "C", desk: "d", deskAuthority: "a", group: "g", outcome: 2, salt: "00".repeat(32), reasoning: { x: 1 }, reasoningSha256: "11".repeat(32), lockTs: 1, revealDeadline: 2 } as RevealPayload;
  const v = await seal(p, "WEB_VIEW_KEY");
  const b = await seal(p);
  assert.notDeepEqual(Buffer.from(v.nonce), Buffer.from(b.nonce));
  assert.equal((await open(v, "WEB_VIEW_KEY")).outcome, 2);
  await assert.rejects(open(v)); // backup key
  await assert.rejects(open(b, "WEB_VIEW_KEY"));
});
