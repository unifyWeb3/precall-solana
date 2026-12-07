// Rules for the browser RPC proxy (/api/rpc). Pure functions so they are unit-tested
// (apps/web/test/rpc-guard.test.ts) without a network.
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { utils } from "@anchor-lang/core";

export const PRECALL = "AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS";
export const PM_AMM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
/** Programs a transaction sent through our proxy may call: ours, pm-AMM, and Solana's standard ones. */
export const ALLOWED_PROGRAMS = new Set([
  PRECALL,
  PM_AMM,
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // SPL Token
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // Associated Token Account
  "11111111111111111111111111111111", // System
  "ComputeBudget111111111111111111111111111111", // Compute Budget
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", // Memo
]);
export const ALLOWED_METHODS = new Set([
  "getAccountInfo", "getMultipleAccounts", "getBalance", "getLatestBlockhash", "getTokenAccountBalance", "getTokenAccountsByOwner",
  "getSignatureStatuses", "getTransaction", "getSlot", "getBlockHeight", "getMinimumBalanceForRentExemption", "getFeeForMessage",
  "isBlockhashValid", "sendTransaction", "simulateTransaction", "getProgramAccounts", "getEpochInfo", "getRecentPrioritizationFees", "getGenesisHash", "getVersion",
]);
/** Reads that may be served from a short cache (never statuses, sends, simulations or block height). */
export const CACHEABLE = new Set(["getAccountInfo", "getMultipleAccounts", "getBalance", "getTokenAccountBalance", "getTokenAccountsByOwner", "getProgramAccounts", "getTransaction", "getMinimumBalanceForRentExemption", "getGenesisHash", "getVersion", "getEpochInfo", "getRecentPrioritizationFees"]);
export const CACHE_MS = 3_000;

export interface RpcCall {
  method?: unknown;
  params?: unknown[];
}
export type Verdict = { ok: true } | { ok: false; status: number; error: string };

/** Program ids invoked by a serialized transaction (legacy or v0), from its static account keys. */
export function programIds(serialized: string, encoding: string | undefined): string[] {
  const bytes = encoding === "base64" ? Buffer.from(serialized, "base64") : Buffer.from(utils.bytes.bs58.decode(serialized));
  const tx = VersionedTransaction.deserialize(bytes);
  const keys = tx.message.staticAccountKeys;
  return [...new Set(tx.message.compiledInstructions.map((ix) => (keys[ix.programIdIndex] ?? PublicKey.default).toBase58()))];
}

export function checkCall(c: RpcCall): Verdict {
  if (!c || typeof c.method !== "string" || !ALLOWED_METHODS.has(c.method)) return { ok: false, status: 403, error: `method not allowed: ${String(c?.method)}` };
  const p = Array.isArray(c.params) ? c.params : [];
  if (c.method === "sendTransaction" || c.method === "simulateTransaction") {
    if (typeof p[0] !== "string") return { ok: false, status: 400, error: "transaction missing" };
    let ids: string[];
    try {
      ids = programIds(p[0], (p[1] as { encoding?: string } | undefined)?.encoding);
    } catch {
      return { ok: false, status: 400, error: "transaction could not be decoded" };
    }
    const bad = ids.filter((id) => !ALLOWED_PROGRAMS.has(id));
    if (bad.length) return { ok: false, status: 403, error: `program not allowed through this proxy: ${bad.join(", ")}` };
  }
  if (c.method === "getProgramAccounts") {
    const cfg = p[1] as { filters?: unknown[] } | undefined;
    if (p[0] !== PRECALL) return { ok: false, status: 403, error: "getProgramAccounts only for the Precall program" };
    if (!Array.isArray(cfg?.filters) || cfg.filters.length === 0) return { ok: false, status: 403, error: "getProgramAccounts needs filters" };
  }
  return { ok: true };
}

/** Per-IP token bucket. Per serverless instance (in memory), so it bounds bursts, not a determined attacker. */
export class Buckets {
  private b = new Map<string, { tokens: number; at: number }>();
  constructor(readonly capacity = 120, readonly perSecond = 10) {}
  take(ip: string, cost: number, now = Date.now()): boolean {
    const s = this.b.get(ip) ?? { tokens: this.capacity, at: now };
    s.tokens = Math.min(this.capacity, s.tokens + ((now - s.at) / 1000) * this.perSecond);
    s.at = now;
    const ok = s.tokens >= cost;
    if (ok) s.tokens -= cost;
    this.b.set(ip, s);
    if (this.b.size > 5000) for (const k of [...this.b.keys()].slice(0, 1000)) this.b.delete(k);
    return ok;
  }
}
export const costOf = (method: string) => (method === "sendTransaction" || method === "simulateTransaction" ? 5 : method === "getProgramAccounts" ? 10 : 1);
