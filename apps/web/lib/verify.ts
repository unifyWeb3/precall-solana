// "Verify this call": rebuild the commit-reveal check from public chain history only. Reads the
// committed hash from the publish_call transaction and the outcome, salt and reasoning hash from the
// reveal transaction, and recomputes sha256(call || outcome || salt || reasoning_sha256). Works after
// the call account is closed. Every RPC call is counted and capped by `limits`:
//   - /api/verify uses ROUTE_LIMITS: one getSignaturesForAddress (at most 25 signatures), then
//     getTransaction only on the expected publish tx (the oldest signature) and the expected reveal tx
//     (the first signature at or after the lock time), with a hard stop at 30 RPC calls;
//   - scripts/verify-call.ts uses SCRIPT_LIMITS (1,000 signatures, no RPC cap) on the caller's own RPC.
// No server-only imports.
import crypto from "node:crypto";
import { PublicKey, type ConfirmedSignatureInfo, type Connection } from "@solana/web3.js";

const PRECALL = "AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS";
const PUBLISH = Buffer.from([95, 104, 119, 98, 50, 186, 238, 115]); // publish_call discriminator (IDL)
const REVEAL = Buffer.from([9, 35, 59, 190, 167, 249, 76, 115]); // reveal discriminator (IDL)
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

export interface VerifyLimits {
  /** Signatures read for the call address (one getSignaturesForAddress). */
  maxSignatures: number;
  /** Hard stop on RPC calls for one verification, including the signature read. */
  maxRpc: number;
  /** The call's lock time, from our call index: the reveal is searched from here on. */
  lockTs?: number;
  /** False when our call index says the call is not revealed: the reveal search is skipped. */
  revealed?: boolean;
}
export const ROUTE_LIMITS: VerifyLimits = { maxSignatures: 25, maxRpc: 30 };
export const SCRIPT_LIMITS: VerifyLimits = { maxSignatures: 1000, maxRpc: Number.POSITIVE_INFINITY };

export interface Verification {
  call: string;
  publish: { signature: string; commitment: string; time: number | null } | null;
  reveal: { signature: string; outcome: number; salt: string; reasoningSha256: string; time: number | null } | null;
  recomputed: string | null;
  /** history-too-long: more signatures than maxSignatures, so the publish tx is out of reach (use the script). */
  status: "match" | "mismatch" | "not-revealed" | "no-publish" | "history-too-long" | "rpc-limit";
  rpcCalls: number;
}

export function commitmentOf(call: string, outcome: number, saltHex: string, reasoningHex: string): string {
  const buf = Buffer.concat([new PublicKey(call).toBuffer(), Buffer.from([outcome]), Buffer.from(saltHex, "hex"), Buffer.from(reasoningHex, "hex")]);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** Public RPCs rate-limit history reads: retry 429s with backoff (0.5, 1, 2, 4 s). Each try is counted. */
async function counted<T>(budget: { used: number; max: number }, f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    if (budget.used >= budget.max) throw new RpcLimit();
    budget.used++;
    try {
      return await f();
    } catch (e) {
      if (i >= 4 || !/429|Too many requests/i.test(String((e as Error).message))) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}
class RpcLimit extends Error {}

export async function verifyCall(conn: Connection, call: string, limits: VerifyLimits = SCRIPT_LIMITS): Promise<Verification> {
  const budget = { used: 0, max: limits.maxRpc };
  const out: Verification = { call, publish: null, reveal: null, recomputed: null, status: "no-publish", rpcCalls: 0 };
  const done = (status: Verification["status"]) => ({ ...out, status, rpcCalls: budget.used });
  try {
    const sigs = (await counted(budget, () => conn.getSignaturesForAddress(new PublicKey(call), { limit: limits.maxSignatures }, "confirmed"))).filter((s) => !s.err).reverse(); // oldest first
    if (sigs.length >= limits.maxSignatures && limits.maxSignatures < 1000) return done("history-too-long");

    /** Fetch one candidate and record a publish or reveal instruction on this call, if it holds one. */
    const read = async (s: ConfirmedSignatureInfo) => {
      const tx = await counted(budget, () => conn.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }));
      if (!tx) return;
      const keys = tx.transaction.message.staticAccountKeys.map((x) => x.toBase58());
      for (const ix of tx.transaction.message.compiledInstructions) {
        if (keys[ix.programIdIndex] !== PRECALL || !ix.accountKeyIndexes.some((a) => keys[a] === call)) continue;
        const d = Buffer.from(ix.data);
        if (d.subarray(0, 8).equals(PUBLISH) && !out.publish) out.publish = { signature: s.signature, commitment: hex(d.subarray(8, 40)), time: tx.blockTime ?? null };
        if (d.subarray(0, 8).equals(REVEAL) && !out.reveal) out.reveal = { signature: s.signature, outcome: d[8]!, salt: hex(d.subarray(9, 41)), reasoningSha256: hex(d.subarray(41, 73)), time: tx.blockTime ?? null };
      }
    };

    // publish_call creates the call account, so it is the oldest signature; keep going only if it isn't.
    for (const s of sigs) {
      if (out.publish) break;
      await read(s);
    }
    if (!out.publish) return done("no-publish");
    if (limits.revealed === false) return done("not-revealed");
    // Nothing can touch the call between its last unlock (before lock) and the reveal, so the first
    // signature at or after the lock time is the reveal; later ones are tried only if it isn't.
    const after = sigs.filter((s) => s.signature !== out.publish!.signature && (limits.lockTs === undefined || (s.blockTime ?? 0) >= limits.lockTs));
    for (const s of after) {
      if (out.reveal) break;
      await read(s);
    }
    if (!out.reveal) return done("not-revealed");
    out.recomputed = commitmentOf(call, out.reveal.outcome, out.reveal.salt, out.reveal.reasoningSha256);
    return done(out.recomputed === out.publish.commitment ? "match" : "mismatch");
  } catch (e) {
    if (e instanceof RpcLimit) return done("rpc-limit");
    throw e;
  }
}
