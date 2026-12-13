// Paid corpus route refused-before-network cases: no facilitator or chain calls are made
// on any path tested here (the happy path is covered by the 2026-12-13 devnet spike).
import assert from "node:assert/strict";
import { test } from "node:test";
import { GET } from "../app/api/v1/corpus/route.ts";

const PAY_TO = "76jZP4WfZPF6Y1Wt1o1Azr84b2q3Gf1qmEZATkTnofgE";
const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/v1/corpus", { headers });
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64");

async function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  const saved = { ...process.env };
  for (const k of ["X402_PAY_TO", "X402_FACILITATOR_URL"]) {
    if (k in env) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  }
  try { await fn(); } finally { process.env = saved; }
}

test("corpus: unconfigured seller is a diagnosable 503, never a fake challenge", async () => {
  await withEnv({ X402_PAY_TO: undefined }, async () => {
    const r = await GET(req());
    assert.equal(r.status, 503);
    assert.match(JSON.stringify(await r.json()), /not configured/);
    assert.equal(r.headers.get("PAYMENT-REQUIRED"), null);
  });
});

test("corpus: malformed payment header is 400 before any facilitator call", async () => {
  await withEnv({ X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: "http://127.0.0.1:9/nope" }, async () => {
    const r = await GET(req({ "payment-signature": "!!!not-base64-json!!!" }));
    assert.equal(r.status, 400);
  });
});

test("corpus: mis-pinned amount/payTo is refused 402 before settlement", async () => {
  await withEnv({ X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: "http://127.0.0.1:9/nope" }, async () => {
    const payload = { x402Version: 2, accepted: { scheme: "exact", network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", asset: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", amount: "1", payTo: PAY_TO }, payload: { transaction: "AAAA" } };
    const r = await GET(req({ "payment-signature": b64(payload) }));
    assert.equal(r.status, 402);
    assert.match(JSON.stringify(await r.json()), /mismatch/);
  });
});

test("corpus: unpaid request with an unreachable facilitator is 503, not a challenge without a fee payer", async () => {
  await withEnv({ X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: "http://127.0.0.1:9/nope" }, async () => {
    const r = await GET(req());
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("PAYMENT-REQUIRED"), null);
  });
});
