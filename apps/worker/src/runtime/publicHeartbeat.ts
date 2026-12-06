// Public heartbeat (user rule, 2026-12-06: /status shows heartbeat and last tick): every
// PUBLIC_HEARTBEAT_SECS the worker sends one memo signed by the relayer key, so anyone can see on
// chain when the worker last ran. ~5000 lamports each (about 0.0007 devnet SOL a day). The memo
// carries no secret: tick number and time only. Best effort: a failure never stops the tick.
import fs from "node:fs";
import path from "node:path";
import { PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction, type Connection, type Keypair } from "@solana/web3.js";
import { RUN_DIR } from "./lease.ts";

export const PUBLIC_HEARTBEAT_SECS = 600;
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const STATE = path.join(RUN_DIR, "public-heartbeat.json");

export const heartbeatMemo = (tick: number, at: Date) => `precall-heartbeat v1 tick=${tick} at=${at.toISOString().slice(0, 19)}Z`;

export async function publicHeartbeat(opts: { connection: Connection; relayer: Keypair; tick: number; now?: Date }): Promise<string> {
  const now = opts.now ?? new Date();
  let last = 0;
  try {
    last = (JSON.parse(fs.readFileSync(STATE, "utf8")) as { at: number }).at;
  } catch {
    /* first run */
  }
  if (now.getTime() / 1000 - last < PUBLIC_HEARTBEAT_SECS) return "not due";
  fs.writeFileSync(STATE, JSON.stringify({ at: Math.floor(now.getTime() / 1000) })); // before sending: never a burst on errors
  const ix = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: opts.relayer.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(heartbeatMemo(opts.tick, now)) });
  const sig = await sendAndConfirmTransaction(opts.connection, new Transaction().add(ix), [opts.relayer], { commitment: "confirmed" });
  return `sent ${sig.slice(0, 12)}…`;
}
