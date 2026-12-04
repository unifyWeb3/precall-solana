// RPC rotation shared by scripts: RPC_URLS from .env in order, rotate on 429 / network errors.
import "dotenv/config";
import { Connection } from "@solana/web3.js";

export const RPCS = (process.env.RPC_URLS ?? "https://api.devnet.solana.com")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

let index = 0;
/** Every RPC request is aborted after this long: a hung request must not stall the worker. */
export const RPC_TIMEOUT_MS = Number(process.env.RPC_TIMEOUT_MS ?? 30_000);
const timedFetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => fetch(input, { ...init, signal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
export const conn = () => new Connection(RPCS[index % RPCS.length]!, { commitment: "confirmed", fetch: timedFetch as never });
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
