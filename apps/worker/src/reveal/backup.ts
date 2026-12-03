// Two backups of every reveal secret, both ciphertext only (see secrets.ts):
// 1. On-chain: a RevealBackup account per call (PDA ["backup", call]) in the Precall program,
//    written by the desk BEFORE publish_call and read back with getAccountInfo. Account data
//    stays readable while rent is paid (tx history on devnet RPCs does not); close_backup returns
//    the rent once the call is settled or closed.
// 2. A JSON file per call in /home/unify/precall/private/reveal-backups (outside every repo,
//    mode 600), in case devnet is reset.
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { backupPda, callPda, deskPda, PRECALL_PROGRAM_ID } from "../../../../packages/sdk/src/pda.ts";
import { CIPHERTEXT_LEN, NONCE_LEN, open, samePayload, seal, type RevealPayload, type Sealed } from "./secrets.ts";

// RevealBackup layout (zero-copy): disc 8 | call 32 | authority 32 | nonce 24 | ciphertext 8208 | bump 1
export const BACKUP_ACCOUNT_LEN = 8 + 32 + 32 + NONCE_LEN + CIPHERTEXT_LEN + 1;
const OFF_NONCE = 72;
const OFF_CT = OFF_NONCE + NONCE_LEN;
const CHUNK = 900; // bytes per write_backup tx (tx limit 1232)

export const JSON_BACKUP_DIR = path.resolve(import.meta.dirname, "../../../../../private/reveal-backups");

export interface OnChainBackup extends Sealed {
  address: PublicKey;
  call: PublicKey;
  authority: PublicKey;
}

export function parseBackup(address: PublicKey, data: Buffer): OnChainBackup {
  if (data.length !== BACKUP_ACCOUNT_LEN) throw new Error(`${address.toBase58()}: not a RevealBackup (${data.length} bytes)`);
  return {
    address,
    call: new PublicKey(data.subarray(8, 40)),
    authority: new PublicKey(data.subarray(40, 72)),
    nonce: Uint8Array.from(data.subarray(OFF_NONCE, OFF_CT)),
    ciphertext: Uint8Array.from(data.subarray(OFF_CT, OFF_CT + CIPHERTEXT_LEN)),
  };
}

export async function readOnChain(connection: Connection, call: PublicKey): Promise<OnChainBackup | null> {
  const a = backupPda(call);
  const info = await connection.getAccountInfo(a, "confirmed");
  return info ? parseBackup(a, info.data) : null;
}

/** Every RevealBackup account in the program (optionally for one desk authority). */
export async function listOnChain(connection: Connection, authority?: PublicKey): Promise<OnChainBackup[]> {
  const filters: ({ dataSize: number } | { memcmp: { offset: number; bytes: string } })[] = [{ dataSize: BACKUP_ACCOUNT_LEN }];
  if (authority) filters.push({ memcmp: { offset: 40, bytes: authority.toBase58() } });
  const accs = await connection.getProgramAccounts(PRECALL_PROGRAM_ID, { commitment: "confirmed", filters });
  return accs.map((a) => parseBackup(a.pubkey, a.account.data as Buffer));
}

// ---- JSON copy ----
interface JsonBackup {
  v: 1;
  call: string;
  account: string;
  authority: string;
  nonce: string; // base64
  ciphertext: string; // base64
  signatures: string[];
  writtenAt: string;
}
export function writeJsonCopy(b: OnChainBackup, signatures: string[]): string {
  fs.mkdirSync(JSON_BACKUP_DIR, { recursive: true, mode: 0o700 });
  const ignore = path.join(JSON_BACKUP_DIR, "..", ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "# never commit: encrypted reveal backups\n*\n");
  const f = path.join(JSON_BACKUP_DIR, `${b.call.toBase58()}.json`);
  const j: JsonBackup = { v: 1, call: b.call.toBase58(), account: b.address.toBase58(), authority: b.authority.toBase58(), nonce: Buffer.from(b.nonce).toString("base64"), ciphertext: Buffer.from(b.ciphertext).toString("base64"), signatures, writtenAt: new Date().toISOString() };
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n", { mode: 0o600 });
  return f;
}
export function listJsonCopies(): OnChainBackup[] {
  if (!fs.existsSync(JSON_BACKUP_DIR)) return [];
  return fs
    .readdirSync(JSON_BACKUP_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const j = JSON.parse(fs.readFileSync(path.join(JSON_BACKUP_DIR, f), "utf8")) as JsonBackup;
      return { address: new PublicKey(j.account), call: new PublicKey(j.call), authority: new PublicKey(j.authority), nonce: Uint8Array.from(Buffer.from(j.nonce, "base64")), ciphertext: Uint8Array.from(Buffer.from(j.ciphertext, "base64")) };
    });
}

// ---- write ----
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const program = (connection: Connection, kp: Keypair): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" }));

/**
 * Seal the payload, write it to the call's RevealBackup account, read it back from chain and
 * decrypt it, then write the JSON copy. Throws (so the caller must not publish) on any mismatch.
 * Idempotent: an existing account that already decrypts to this payload is kept.
 */
export async function backupRevealSecret(opts: { connection: Connection; desk: Keypair; group: PublicKey; payload: RevealPayload; log?: (what: string, sig: string) => void }): Promise<{ account: PublicKey; signatures: string[]; jsonFile: string }> {
  const { connection, desk: kp, group, payload } = opts;
  const desk = deskPda(kp.publicKey);
  const call = callPda(desk, group);
  if (call.toBase58() !== payload.call) throw new Error(`payload call ${payload.call} != derived ${call.toBase58()}`);
  const p = program(connection, kp);
  const sigs: string[] = [];

  const existing = await readOnChain(connection, call);
  if (existing) {
    const prev = await open(existing).catch(() => null);
    if (prev && samePayload(prev, payload)) return { account: existing.address, signatures: [], jsonFile: writeJsonCopy(existing, []) };
    if (await connection.getAccountInfo(call)) throw new Error(`backup ${existing.address.toBase58()} holds a different secret and call ${payload.call} is live; refusing to overwrite`);
    // Stale or partial backup for a call that was never published: close it, then write fresh.
    const s = await p.methods.closeBackup().accountsPartial({ authority: kp.publicKey, backup: existing.address, call }).rpc();
    sigs.push(s);
    opts.log?.(`close stale reveal backup ${existing.address.toBase58()}`, s);
  }

  const sealed = await seal(payload); // fresh random nonce
  const account = backupPda(call);
  const s0 = await p.methods.initBackup(Array.from(sealed.nonce)).accountsPartial({ authority: kp.publicKey, desk, marketGroup: group, call, backup: account }).rpc();
  sigs.push(s0);
  opts.log?.(`init_backup ${account.toBase58()} (encrypted reveal secret, call ${payload.call})`, s0);
  const writes: Promise<string>[] = [];
  for (let off = 0; off < sealed.ciphertext.length; off += CHUNK) {
    const chunk = Buffer.from(sealed.ciphertext.subarray(off, off + CHUNK));
    writes.push(p.methods.writeBackup(off, chunk).accountsPartial({ authority: kp.publicKey, backup: account }).rpc());
  }
  const ws = await Promise.all(writes);
  sigs.push(...ws);
  opts.log?.(`write_backup x${ws.length} (${sealed.ciphertext.length} bytes ciphertext) for call ${payload.call}`, ws[ws.length - 1]!);

  // Read back from chain, decrypt, compare: the backup counts only if it restores.
  const back = await readOnChain(connection, call);
  if (!back) throw new Error(`backup ${account.toBase58()} not found after write`);
  if (!Buffer.from(back.nonce).equals(Buffer.from(sealed.nonce)) || !Buffer.from(back.ciphertext).equals(Buffer.from(sealed.ciphertext))) throw new Error(`backup ${account.toBase58()} read-back bytes differ`);
  if (!samePayload(await open(back), payload)) throw new Error(`backup ${account.toBase58()} decrypts to a different payload`);
  return { account, signatures: sigs, jsonFile: writeJsonCopy(back, sigs) };
}

/** Return the rent of a settled/closed call's backup to the desk. */
export async function closeRevealBackup(connection: Connection, kp: Keypair, call: PublicKey): Promise<string> {
  return program(connection, kp).methods.closeBackup().accountsPartial({ authority: kp.publicKey, backup: backupPda(call), call }).rpc();
}
