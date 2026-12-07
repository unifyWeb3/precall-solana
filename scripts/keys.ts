// Creates the project's keypairs in ./keys (gitignored) if they don't exist yet.
// Prints public keys only; secret keys never leave the files.
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";

export const KEY_NAMES = [
  "upgrade-authority",
  "admin",
  "resolver",
  "treasury",
  "desk-sharp",
  "desk-volume",
  "relayer",
  "demo-user",
  "demo-user-2",
  "desk-test-a", // E2E test-market desks only: keep test calls out of the real desks' records
  "desk-test-b",
  "precall-program",
  "heartbeat", // signs only the worker's public heartbeat memo (every 10 min); holds a little devnet SOL for fees
  "round-tester", // devnet only: OUR claim-check wallet in every practice round (never counted in traction)
  "web-faucet", // devnet only: the site's "Get test funds" SOL drip; its secret goes to Vercel (server-only), holds <= ~1 SOL
] as const;
export type KeyName = (typeof KEY_NAMES)[number];

export const KEYS_DIR = path.resolve(import.meta.dirname, "..", "keys");

export function keyPath(name: KeyName) {
  return path.join(KEYS_DIR, `${name}.json`);
}

export function loadKey(name: KeyName): Keypair {
  const raw = JSON.parse(fs.readFileSync(keyPath(name), "utf8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function main() {
  fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
  for (const name of KEY_NAMES) {
    const file = keyPath(name);
    let created = false;
    if (!fs.existsSync(file)) {
      const kp = Keypair.generate();
      fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
      created = true;
    }
    console.log(`${name.padEnd(18)} ${loadKey(name).publicKey.toBase58()}${created ? "  (created)" : ""}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
