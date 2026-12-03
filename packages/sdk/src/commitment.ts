// Call commitment: sha256(call_pubkey || outcome_index u8 || salt[32] || reasoning_sha256[32]).
// Must match programs/precall/src/math.rs `commitment`.
import { createHash, randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";

export type Outcome = 0 | 1 | 2; // home, draw, away
export const OUTCOME_LABELS = ["Home", "Draw", "Away"] as const;

export function sha256(data: Uint8Array | string): Uint8Array {
  return new Uint8Array(createHash("sha256").update(data).digest());
}

/** Canonical JSON (sorted keys) so the reasoning hash is reproducible from the published packet. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
}

export function reasoningHash(callPacket: unknown): Uint8Array {
  return sha256(canonicalJson(callPacket));
}

export function newSalt(): Uint8Array {
  return new Uint8Array(randomBytes(32));
}

export function computeCommitment(call: PublicKey, outcome: Outcome, salt: Uint8Array, reasoningSha256: Uint8Array): Uint8Array {
  if (salt.length !== 32 || reasoningSha256.length !== 32) throw new Error("salt and reasoning hash must be 32 bytes");
  if (![0, 1, 2].includes(outcome)) throw new Error("outcome must be 0, 1 or 2");
  const buf = new Uint8Array(32 + 1 + 32 + 32);
  buf.set(call.toBytes(), 0);
  buf[32] = outcome;
  buf.set(salt, 33);
  buf.set(reasoningSha256, 65);
  return sha256(buf);
}
