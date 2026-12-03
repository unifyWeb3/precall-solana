// Rebuild the local reveal-secret store (apps/worker/cache/private) from the encrypted backups:
// on-chain RevealBackup accounts first, then the JSON copies in /home/unify/precall/private/
// reveal-backups (e.g. after a devnet reset). Each secret is verified before it is written
// (decrypts, hashes, reproduces the on-chain commitment). Prints addresses and counts only.
//
//   tsx scripts/restore-reveals.ts [--call <call PDA>] [--source chain|json|both] [--force]
import "dotenv/config";
import { restoreSecrets, type Source } from "../apps/worker/src/reveal/restore.ts";
import { conn } from "./rpc.ts";

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const src = arg("--source") ?? "both";
if (!["chain", "json", "both"].includes(src)) throw new Error("--source must be chain|json|both");
const sources: Source[] = src === "both" ? ["chain", "json"] : [src as Source];
const only = arg("--call");

const results = await restoreSecrets({ connection: conn(), only, sources, force: process.argv.includes("--force") });
for (const r of results) console.log(`${r.status === "failed" ? "CRITICAL" : r.status} ${r.call} from ${r.source} ${r.account}: ${r.detail}`);
if (only && !results.some((r) => r.status !== "failed")) console.log(`CRITICAL ${only}: no usable backup in ${src}`);
const counts = { restored: 0, "already-present": 0, failed: 0 };
for (const r of results) counts[r.status]++;
console.log(JSON.stringify(counts));
process.exit(counts.failed || (only && !results.some((r) => r.status !== "failed")) ? 1 : 0);
