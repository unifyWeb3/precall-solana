// "Verify this call": rebuild the commit-reveal check from public chain history only. Finds the
// publish_call and reveal transactions among the call address's signatures (so it works after the call
// account is closed), reads the committed hash from publish_call and the outcome, salt and reasoning
// hash from reveal, and recomputes sha256(call || outcome || salt || reasoning_sha256).
// Used by /api/verify and scripts/verify-call.ts. No server-only imports.
import crypto from "node:crypto";
import { PublicKey, type Connection } from "@solana/web3.js";

const PRECALL = "AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS";
const PUBLISH = Buffer.from([95, 104, 119, 98, 50, 186, 238, 115]); // publish_call discriminator (IDL)
const REVEAL = Buffer.from([9, 35, 59, 190, 167, 249, 76, 115]); // reveal discriminator (IDL)
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

export interface Verification {
  call: string;
  publish: { signature: string; commitment: string; time: number | null } | null;
  reveal: { signature: string; outcome: number; salt: string; reasoningSha256: string; time: number | null } | null;
  recomputed: string | null;
  status: "match" | "mismatch" | "not-revealed" | "no-publish";
}

/** Public RPCs rate-limit history reads: retry 429s with backoff (0.5, 1, 2, 4 s). */
async function withBackoff<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= 4 || !/429|Too many requests/i.test(String((e as Error).message))) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

export function commitmentOf(call: string, outcome: number, saltHex: string, reasoningHex: string): string {
  const buf = Buffer.concat([new PublicKey(call).toBuffer(), Buffer.from([outcome]), Buffer.from(saltHex, "hex"), Buffer.from(reasoningHex, "hex")]);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export async function verifyCall(conn: Connection, call: string): Promise<Verification> {
  // Oldest first: publish is the call's first transaction and reveal comes soon after the lock.
  const sigs = (await conn.getSignaturesForAddress(new PublicKey(call), { limit: 1000 }, "confirmed")).filter((s) => !s.err).reverse();
  const out: Verification = { call, publish: null, reveal: null, recomputed: null, status: "no-publish" };
  for (let i = 0; i < sigs.length && !(out.publish && out.reveal); i++) {
    const batch = [sigs[i]!];
    const txs = [await withBackoff(() => conn.getTransaction(batch[0]!.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))];
    txs.forEach((tx, k) => {
      if (!tx) return;
      const keys = tx.transaction.message.staticAccountKeys.map((x) => x.toBase58());
      for (const ix of tx.transaction.message.compiledInstructions) {
        if (keys[ix.programIdIndex] !== PRECALL || !ix.accountKeyIndexes.some((a) => keys[a] === call)) continue;
        const d = Buffer.from(ix.data);
        if (d.subarray(0, 8).equals(PUBLISH) && !out.publish) out.publish = { signature: batch[k]!.signature, commitment: hex(d.subarray(8, 40)), time: tx.blockTime ?? null };
        if (d.subarray(0, 8).equals(REVEAL) && !out.reveal) out.reveal = { signature: batch[k]!.signature, outcome: d[8]!, salt: hex(d.subarray(9, 41)), reasoningSha256: hex(d.subarray(41, 73)), time: tx.blockTime ?? null };
      }
    });
  }
  if (!out.publish) return out;
  if (!out.reveal) return { ...out, status: "not-revealed" };
  out.recomputed = commitmentOf(call, out.reveal.outcome, out.reveal.salt, out.reveal.reasoningSha256);
  out.status = out.recomputed === out.publish.commitment ? "match" : "mismatch";
  return out;
}
