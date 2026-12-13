import assert from "node:assert/strict";
import { test } from "node:test";
import bs58 from "bs58";
import sodium from "libsodium-wrappers";
import { startAdminTrigger } from "../src/runtime/adminTrigger.ts";

await sodium.ready;

interface SignKeypair { publicKey: Uint8Array; privateKey: Uint8Array }

function wallet() {
  const kp = sodium.crypto_sign_keypair() as unknown as SignKeypair;
  return { kp, pubkey: bs58.encode(kp.publicKey) };
}

function signed(kp: SignKeypair, pubkey: string, nonce: string, issuedAt: number, expiresAt: number) {
  const message = ["precall-admin-tick", `wallet:${pubkey}`, `nonce:${nonce}`, `issuedAt:${issuedAt}`, `expiresAt:${expiresAt}`].join("\n");
  const sig = sodium.crypto_sign_detached(new TextEncoder().encode(message), kp.privateKey);
  return { wallet: pubkey, message, signature: bs58.encode(sig) };
}

const post = (port: number, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}/trigger`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("admin trigger: disabled without allowlist, then signed flow works exactly once", async () => {
  const admin = wallet();
  const outsider = wallet();
  const other = wallet();
  let ticks = 0;
  const now0 = 1_800_000_000;

  const disabled = await startAdminTrigger({ port: 0, adminWallets: [], runTickNow: async () => { ticks++; return true; }, now: () => now0 });
  try {
    const r = await post(disabled.port, signed(admin.kp, admin.pubkey, "a".repeat(32), now0, now0 + 300));
    assert.equal(r.status, 503);
    assert.equal(ticks, 0);
  } finally { await disabled.close(); }

  const srv = await startAdminTrigger({
    port: 0,
    adminWallets: [admin.pubkey],
    secret: "test-secret",
    runTickNow: async () => { ticks++; await new Promise((r) => setTimeout(r, 30)); return true; },
    now: () => now0,
  });
  try {
    const secret = { "x-worker-secret": "test-secret" };
    // no secret -> 401
    assert.equal((await post(srv.port, signed(admin.kp, admin.pubkey, "b".repeat(32), now0, now0 + 300))).status, 401);
    // non-admin wallet -> 403
    assert.equal((await post(srv.port, signed(outsider.kp, outsider.pubkey, "c".repeat(32), now0, now0 + 300), secret)).status, 403);
    // tampered signature -> 401
    const good = signed(admin.kp, admin.pubkey, "d".repeat(32), now0, now0 + 300);
    const tampered = { ...good, signature: bs58.encode(sodium.crypto_sign_detached(new TextEncoder().encode("other"), admin.kp.privateKey)) };
    assert.equal((await post(srv.port, tampered, secret)).status, 401);
    // expired window -> 401
    assert.equal((await post(srv.port, signed(admin.kp, admin.pubkey, "e".repeat(32), now0 - 1000, now0 - 700), secret)).status, 401);
    // over-wide window (>600s) -> 401
    assert.equal((await post(srv.port, signed(admin.kp, admin.pubkey, "f".repeat(32), now0, now0 + 3600), secret)).status, 401);
    // happy path -> 202 started, tick runs once
    const ok = await post(srv.port, good, secret);
    assert.equal(ok.status, 202);
    assert.deepEqual(await ok.json(), { started: true });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(ticks, 1);
    // replay of the same signed request -> nonce consumed, 401, no second tick
    assert.equal((await post(srv.port, good, secret)).status, 401);
    assert.equal(ticks, 1);
    // healthz
    const h = await (await fetch(`http://127.0.0.1:${srv.port}/healthz`)).json();
    assert.equal(h.ok, true);
    assert.equal(h.noncesRemembered, 1);
    void other;
  } finally { await srv.close(); }
});

test("admin trigger: concurrent request while a tick runs is accepted but starts nothing", async () => {
  const admin = wallet();
  const now0 = 1_800_000_000;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let calls = 0;
  const srv = await startAdminTrigger({
    port: 0,
    adminWallets: [admin.pubkey],
    now: () => now0,
    runTickNow: async () => { calls++; await gate; return true; },
  });
  try {
    const first = await post(srv.port, signed(admin.kp, admin.pubkey, "1".repeat(32), now0, now0 + 300));
    assert.equal(first.status, 202);
    assert.deepEqual(await first.json(), { started: true });
    const second = await post(srv.port, signed(admin.kp, admin.pubkey, "2".repeat(32), now0, now0 + 300));
    assert.equal(second.status, 202);
    assert.deepEqual(await second.json(), { started: false, reason: "tick already running" });
    release();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(calls, 1);
    assert.equal(srv.state().tickInFlight, false);
  } finally { await srv.close(); }
});
