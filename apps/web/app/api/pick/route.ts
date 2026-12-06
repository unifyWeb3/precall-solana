// Serves a call's pick and reasoning to a wallet that unlocked it. Rule (user, 2026-12-05):
//   (a) the caller signs a fresh message proving it owns the wallet (5 min window),
//   (b) an Unlock PDA exists on chain for that wallet and call,
//   (c) the call's lock time has not passed, OR the call is revealed.
// Anything else: no pick. Responses are Cache-Control: no-store; logs hold call id and wallet only.
// The pick is decrypted from the call's ["view", call] account with WEB_VIEW_KEY (server-only).
import zlib from "node:zlib";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { connection, program } from "@/lib/server/chain";
import { OUTCOMES, pickMessage, unlockPda, viewPda } from "@/lib/config";

export const dynamic = "force-dynamic";
const FRESH_MS = 5 * 60_000;
const NONCE = 24;
const CT = 8192 + 16;
const OFF_NONCE = 72;

const deny = (status: number, error: string, call?: string, wallet?: string) => {
  console.log(`pick denied call=${call ?? "-"} wallet=${wallet ?? "-"} (${status})`);
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
};

function viewKey(): Uint8Array {
  const b64 = process.env.WEB_VIEW_KEY;
  if (!b64) throw new Error("WEB_VIEW_KEY is not set");
  const k = Uint8Array.from(Buffer.from(b64, "base64"));
  if (k.length !== 32) throw new Error("WEB_VIEW_KEY must be 32 bytes");
  return k;
}

export async function POST(req: Request) {
  let b: { call?: string; wallet?: string; issuedAt?: string; signature?: string };
  try {
    b = await req.json();
  } catch {
    return deny(400, "bad request");
  }
  let call: PublicKey, wallet: PublicKey;
  try {
    call = new PublicKey(String(b.call));
    wallet = new PublicKey(String(b.wallet));
  } catch {
    return deny(400, "bad call or wallet");
  }
  const c = call.toBase58();
  const w = wallet.toBase58();

  // (a) fresh signature by the wallet
  const issued = Date.parse(String(b.issuedAt));
  if (!Number.isFinite(issued) || Date.now() - issued > FRESH_MS || issued - Date.now() > 60_000) return deny(401, "signature expired; sign again", c, w);
  let sig: Uint8Array;
  try {
    sig = bs58.decode(String(b.signature));
  } catch {
    return deny(400, "bad signature encoding", c, w);
  }
  const msg = new TextEncoder().encode(pickMessage(c, w, String(b.issuedAt)));
  if (sig.length !== 64 || !nacl.sign.detached.verify(msg, sig, wallet.toBytes())) return deny(401, "signature does not match the wallet", c, w);

  // (b) Unlock PDA on chain
  const conn = connection();
  if (!(await conn.getAccountInfo(unlockPda(call, wallet), "confirmed"))) return deny(403, "this wallet has not unlocked this call", c, w);

  // (c) before lock, or revealed
  const a = await program().account.call.fetchNullable(call);
  if (!a) return deny(404, "call is closed; its revealed pick is on the call page", c, w);
  const now = Math.floor(Date.now() / 1000);
  if (!(now < Number(a.lockTs) || a.revealed)) return deny(403, "the match has kicked off; the pick shows again once the desk reveals it (about 15 minutes after kickoff)", c, w);

  // Decrypt the web view copy.
  const info = await conn.getAccountInfo(viewPda(call), "confirmed");
  if (!info) return deny(503, "pick copy not available yet; try again in a minute", c, w);
  const d = info.data;
  const nonce = d.subarray(OFF_NONCE, OFF_NONCE + NONCE);
  const ct = d.subarray(OFF_NONCE + NONCE, OFF_NONCE + NONCE + CT);
  let key: Uint8Array;
  try {
    key = viewKey();
  } catch {
    return deny(503, "pick service is not configured yet; try again later", c, w);
  }
  const plain = nacl.secretbox.open(Uint8Array.from(ct), Uint8Array.from(nonce), key);
  if (!plain) return deny(500, "pick copy could not be opened", c, w);
  const n = new DataView(plain.buffer, plain.byteOffset).getUint32(0);
  const payload = JSON.parse(zlib.gunzipSync(Buffer.from(plain.subarray(4, 4 + n))).toString("utf8"));
  if (payload.call !== c) return deny(500, "pick copy mismatch", c, w);
  const r = payload.reasoning ?? {};
  console.log(`pick served call=${c} wallet=${w}`);
  return Response.json(
    {
      call: c,
      outcome: payload.outcome,
      outcomeName: OUTCOMES[payload.outcome],
      match: r.match ?? null,
      model: r.model ?? null,
      votes: r.votes ?? null,
      skeptic: r.skeptic ?? null,
      fairPrice: r.fairPrice ?? null,
      gates: r.gates ? { pass: r.gates.pass, confidence: r.gates.confidence, edgePts: r.gates.edgePts ?? null } : null,
      evidence: Array.isArray(r.evidence) ? r.evidence.slice(0, 12) : null,
      reasoningSha256: payload.reasoningSha256,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
