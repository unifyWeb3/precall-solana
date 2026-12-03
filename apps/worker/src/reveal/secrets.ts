// Reveal secrets: what a desk needs to reveal a call (outcome, salt, reasoning JSON + its hash).
// Primary copy: apps/worker/cache/private/call-<call>.json (gitignored, mode 600).
// Backups (see backup.ts) hold only ciphertext: libsodium secretbox (XSalsa20-Poly1305) under
// REVEAL_BACKUP_KEY (32 bytes, base64, in precall-solana/.env), a fresh random 24-byte nonce per
// message, and a plaintext padded to a fixed 8,192 bytes so length reveals nothing.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import sodium from "libsodium-wrappers";

export interface RevealPayload {
  v: 1;
  call: string;
  desk: string; // desk id (sharp / volume / desk-test-a ...)
  deskAuthority: string;
  group: string;
  outcome: number;
  salt: string; // hex, 32 bytes
  reasoning: unknown; // the full call packet (its sha256 is in the commitment)
  reasoningSha256: string; // hex
  lockTs: number;
  revealDeadline: number;
}

/** Must equal the program's BACKUP_PLAINTEXT_LEN / BACKUP_CIPHERTEXT_LEN. */
export const PLAINTEXT_LEN = 8192;
export const NONCE_LEN = 24;
export const CIPHERTEXT_LEN = PLAINTEXT_LEN + 16;

export const PRIVATE_DIR = path.resolve(import.meta.dirname, "../../cache/private");
const localFile = (call: string) => path.join(PRIVATE_DIR, `call-${call}.json`);

export function saveLocal(p: RevealPayload): void {
  fs.mkdirSync(PRIVATE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(localFile(p.call), JSON.stringify(p, null, 2), { mode: 0o600 });
}
export function loadLocal(call: string): RevealPayload | null {
  const f = localFile(call);
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as RevealPayload) : null;
}
export function deleteLocal(call: string): void {
  fs.rmSync(localFile(call), { force: true });
}

async function key(): Promise<Uint8Array> {
  await sodium.ready;
  const b64 = process.env.REVEAL_BACKUP_KEY;
  if (!b64) throw new Error("REVEAL_BACKUP_KEY is not set in precall-solana/.env");
  const k = Uint8Array.from(Buffer.from(b64, "base64"));
  if (k.length !== sodium.crypto_secretbox_KEYBYTES) throw new Error(`REVEAL_BACKUP_KEY must be ${sodium.crypto_secretbox_KEYBYTES} bytes`);
  return k;
}

/** Fixed-length plaintext: u32 BE length || gzip(json) || zeros, always PLAINTEXT_LEN bytes. */
export function pad(p: RevealPayload): Uint8Array {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(p)), { level: 9 });
  if (gz.length + 4 > PLAINTEXT_LEN) throw new Error(`reveal payload for ${p.call} is ${gz.length} bytes gzipped; max ${PLAINTEXT_LEN - 4}. Refusing to publish a call whose secret cannot be backed up.`);
  const out = new Uint8Array(PLAINTEXT_LEN);
  new DataView(out.buffer).setUint32(0, gz.length);
  out.set(gz, 4);
  return out;
}
function unpad(b: Uint8Array): RevealPayload {
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0);
  if (b.length !== PLAINTEXT_LEN || n + 4 > PLAINTEXT_LEN) throw new Error("bad padded plaintext");
  return JSON.parse(zlib.gunzipSync(b.subarray(4, 4 + n)).toString("utf8")) as RevealPayload;
}

export interface Sealed {
  nonce: Uint8Array; // 24 bytes, fresh per message
  ciphertext: Uint8Array; // CIPHERTEXT_LEN bytes
}

export async function seal(p: RevealPayload): Promise<Sealed> {
  const k = await key();
  const nonce = sodium.randombytes_buf(NONCE_LEN); // never reused: a new random nonce for every seal
  const ciphertext = sodium.crypto_secretbox_easy(pad(p), nonce, k);
  if (ciphertext.length !== CIPHERTEXT_LEN) throw new Error("unexpected ciphertext length");
  return { nonce, ciphertext };
}

/** Throws if the key is wrong or a byte was changed (Poly1305 MAC). */
export async function open(s: Sealed): Promise<RevealPayload> {
  const k = await key();
  return unpad(sodium.crypto_secretbox_open_easy(s.ciphertext, s.nonce, k));
}

export const samePayload = (a: RevealPayload, b: RevealPayload) =>
  a.call === b.call && a.outcome === b.outcome && a.salt === b.salt && a.reasoningSha256 === b.reasoningSha256;
