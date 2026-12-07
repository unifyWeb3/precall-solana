// Measure the tester's claim step: the site's claim_unlocker, signed by a keys/ test wallet, with
// the SOL change it causes (the unlock account's rent comes back to the wallet that paid it).
// Usage (from apps/web): npx tsx --env-file=../../.env ../../scripts/debug/claim-run.ts <callId> <keyName>
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { claimUnlockerIxs } from "../../apps/web/lib/tx.ts";

const [callId, keyName] = process.argv.slice(2);
if (!callId || !keyName || !/^fresh-run-\d+$/.test(keyName)) throw new Error("usage: claim-run.ts <callId> fresh-run-N");
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, `../../keys/${keyName}.json`), "utf8"))));
const before = await conn.getBalance(kp.publicKey, "confirmed");
const sig = await sendAndConfirmTransaction(conn, new Transaction().add(...(await claimUnlockerIxs(conn, kp.publicKey, new PublicKey(callId)))), [kp], { commitment: "confirmed" });
const after = await conn.getBalance(kp.publicKey, "confirmed");
console.log(`claim https://solscan.io/tx/${sig}?cluster=devnet`);
console.log(`wallet ${kp.publicKey.toBase58()} SOL ${before} -> ${after} lamports (claim change ${after - before}; negative = spent)`);
process.exit(0);
