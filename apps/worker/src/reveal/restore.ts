// Restore reveal secrets from the encrypted backups into the local store, verifying each one:
// it must decrypt (MAC), name the same call, hash its reasoning to the stored hash and, if the
// call exists on chain, reproduce the call's commitment. Results carry no secret fields.
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { computeCommitment, reasoningHash, type Outcome } from "../../../../packages/sdk/src/commitment.ts";
import { listJsonCopies, listOnChain, readOnChain, type OnChainBackup } from "./backup.ts";
import { loadLocal, open, samePayload, saveLocal, type RevealPayload } from "./secrets.ts";

export type Source = "chain" | "json";
export interface RestoreResult {
  call: string;
  source: Source;
  account: string;
  status: "restored" | "already-present" | "failed";
  detail: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const reader = (connection: Connection): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
const hexb = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));

/** Null if the payload is consistent with its backup and (when it exists) the on-chain call. */
export async function verifyPayload(connection: Connection, call: PublicKey, p: RevealPayload): Promise<string | null> {
  if (p.call !== call.toBase58()) return "payload names a different call";
  if (Buffer.from(reasoningHash(p.reasoning)).toString("hex") !== p.reasoningSha256) return "reasoning does not hash to reasoningSha256";
  const c = await reader(connection).account.call.fetchNullable(call);
  if (!c) return null; // closed or never published: nothing on chain to compare
  const want = computeCommitment(call, p.outcome as Outcome, hexb(p.salt), hexb(p.reasoningSha256));
  return Buffer.from(want).equals(Buffer.from(c.commitment)) ? null : "does not reproduce the on-chain commitment";
}

async function restoreFrom(connection: Connection, b: OnChainBackup, source: Source, force: boolean): Promise<RestoreResult> {
  const r = { call: b.call.toBase58(), source, account: b.address.toBase58() };
  let p: RevealPayload;
  try {
    p = await open(b);
  } catch {
    return { ...r, status: "failed", detail: "does not decrypt (wrong REVEAL_BACKUP_KEY or tampered)" };
  }
  const bad = await verifyPayload(connection, b.call, p);
  if (bad) return { ...r, status: "failed", detail: bad };
  const local = loadLocal(r.call);
  if (local && samePayload(local, p) && !force) return { ...r, status: "already-present", detail: "local copy identical" };
  if (local && !samePayload(local, p) && !force) return { ...r, status: "failed", detail: "local copy differs from backup; not overwritten" };
  saveLocal(p);
  return { ...r, status: "restored", detail: "verified" };
}

/** Restore all (or one) call(s): on-chain accounts first, JSON copies for anything else. */
export async function restoreSecrets(opts: { connection: Connection; only?: string; sources?: Source[]; force?: boolean }): Promise<RestoreResult[]> {
  const { connection } = opts;
  const sources = opts.sources ?? ["chain", "json"];
  const out: RestoreResult[] = [];
  const done = new Set<string>();
  for (const source of sources) {
    const list = source === "chain" ? (opts.only ? [await readOnChain(connection, new PublicKey(opts.only))].filter((x): x is OnChainBackup => !!x) : await listOnChain(connection)) : listJsonCopies();
    for (const b of list) {
      const call = b.call.toBase58();
      if ((opts.only && call !== opts.only) || done.has(call)) continue;
      const res = await restoreFrom(connection, b, source, !!opts.force);
      out.push(res);
      if (res.status !== "failed") done.add(call);
    }
  }
  return out;
}

/** Local secret for a call, restored from backup if the local copy is missing. */
export async function secretFor(connection: Connection, call: PublicKey): Promise<{ payload: RevealPayload; restoredFrom?: Source } | null> {
  const local = loadLocal(call.toBase58());
  if (local) return { payload: local };
  const res = (await restoreSecrets({ connection, only: call.toBase58() })).find((r) => r.status === "restored");
  const p = loadLocal(call.toBase58());
  return p ? { payload: p, restoredFrom: res?.source } : null;
}
