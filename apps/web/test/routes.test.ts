// Route handlers called directly (no server, no network): every case here is refused before any chain read.
import { test } from "node:test";
import assert from "node:assert/strict";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { Keypair, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { POST as pick } from "../app/api/pick/route.ts";
import { POST as rpc } from "../app/api/rpc/route.ts";
import { pickMessage } from "../lib/config.ts";

const req = (url: string, body: unknown) => new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.0.0.1" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const call = Keypair.generate().publicKey.toBase58();

test("/api/pick: malformed body and bad addresses are 400, never a pick", async () => {
  assert.equal((await pick(req("/api/pick", "{not json"))).status, 400);
  assert.equal((await pick(req("/api/pick", { call: "nope", wallet: "nope" }))).status, 400);
});

test("/api/pick: an expired or foreign signature is 401", async () => {
  const w = Keypair.generate();
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  const sign = (kp: Keypair, at: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(pickMessage(call, w.publicKey.toBase58(), at)), kp.secretKey));
  const expired = await pick(req("/api/pick", { call, wallet: w.publicKey.toBase58(), issuedAt: old, signature: sign(w, old) }));
  assert.equal(expired.status, 401);
  const now = new Date().toISOString();
  const foreign = await pick(req("/api/pick", { call, wallet: w.publicKey.toBase58(), issuedAt: now, signature: sign(Keypair.generate(), now) }));
  assert.equal(foreign.status, 401);
  assert.equal(foreign.headers.get("cache-control"), "no-store");
});

test("/api/rpc: disallowed method and foreign-program transaction are 403; empty batch is 400", async () => {
  assert.equal((await rpc(req("/api/rpc", { jsonrpc: "2.0", id: 1, method: "requestAirdrop", params: [] }))).status, 403);
  assert.equal((await rpc(req("/api/rpc", []))).status, 400);
  const payer = Keypair.generate();
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: payer.publicKey, lamports: 1 }),
    new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [], data: Buffer.alloc(0) }),
  );
  const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const r = await rpc(req("/api/rpc", { jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [raw, { encoding: "base64" }] }));
  assert.equal(r.status, 403);
  assert.match(((await r.json()) as { error: string }).error, /program not allowed/);
});
