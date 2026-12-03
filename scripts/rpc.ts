// RPC rotation shared by scripts: RPC_URLS from .env in order, rotate on 429 / network errors.
import "dotenv/config";
import { Connection } from "@solana/web3.js";

export const RPCS = (process.env.RPC_URLS ?? "https://api.devnet.solana.com")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

let index = 0;
export const conn = () => new Connection(RPCS[index % RPCS.length]!, "confirmed");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryable(e: unknown) {
  const m = String((e as Error)?.message ?? e);
  return /429|Too Many Requests|rate limit|fetch failed|ECONNRESET|ETIMEDOUT|503|502|socket hang up/i.test(m);
}

/** Runs `fn` against the current RPC; on a retryable error rotates to the next RPC and backs off. */
export async function withRpc<T>(fn: (c: Connection) => Promise<T>, attempts = 6): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn(conn());
    } catch (e) {
      last = e;
      if (!retryable(e)) throw e;
      index++;
      await sleep(Math.min(1000 * 2 ** i, 15_000));
    }
  }
  throw last;
}

/** Host only, for logs (never print API keys embedded in RPC URLs). */
export const rpcHost = () => new URL(RPCS[index % RPCS.length]!).host;
