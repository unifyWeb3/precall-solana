// Public heartbeat (user rule, 2026-12-06: /status shows heartbeat and last tick): every
// PUBLIC_HEARTBEAT_SECS the worker sends one memo signed by the dedicated "heartbeat" key (it signs
// nothing else), so anyone can see on chain when the worker last ran. 5000 lamports each, 144 a day
// = 0.00072 devnet SOL a day. The memo carries no secret: tick number and time only.
// Never blocks the crank: it is the tick's last job, errors are caught by the job wrapper, it is
// attempted at most once per 10 min (state written before sending), and the send is capped at 20 s.
import fs from "node:fs";
import path from "node:path";
import { PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction, type Connection, type Keypair } from "@solana/web3.js";
import { RUN_DIR } from "./lease.ts";

export const PUBLIC_HEARTBEAT_SECS = 600;
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const STATE = path.join(RUN_DIR, "public-heartbeat.json");

export const heartbeatMemo = (tick: number, at: Date) => `precall-heartbeat v1 tick=${tick} at=${at.toISOString().slice(0, 19)}Z`;

export const HEARTBEAT_SEND_TIMEOUT_MS = 20_000;

export async function publicHeartbeat(opts: { connection: Connection; signer: Keypair; tick: number; now?: Date; timeoutMs?: number; stateFile?: string }): Promise<string> {
  const ms = opts.timeoutMs ?? HEARTBEAT_SEND_TIMEOUT_MS;
  const stateFile = opts.stateFile ?? STATE;
  const now = opts.now ?? new Date();
  let last = 0;
  try {
    last = (JSON.parse(fs.readFileSync(stateFile, "utf8")) as { at: number }).at;
  } catch {
    /* first run */
  }
  if (now.getTime() / 1000 - last < PUBLIC_HEARTBEAT_SECS) return "not due";
  fs.writeFileSync(stateFile, JSON.stringify({ at: Math.floor(now.getTime() / 1000) })); // before sending: never a burst on errors
  const ix = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: opts.signer.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(heartbeatMemo(opts.tick, now)) });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`heartbeat send over ${ms / 1000} s, skipped`)), ms)));
  try {
    const sig = await Promise.race([sendAndConfirmTransaction(opts.connection, new Transaction().add(ix), [opts.signer], { commitment: "confirmed" }), timeout]);
    return `sent ${sig.slice(0, 12)}…`;
  } finally {
    clearTimeout(timer);
  }
}
