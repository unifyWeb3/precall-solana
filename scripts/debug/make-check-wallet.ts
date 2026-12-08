// Create keys/check-wallet.json once (the post-deploy check's persistent wallet). Prints only the address.
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
const f = path.resolve(import.meta.dirname, "../../keys/check-wallet.json");
if (fs.existsSync(f)) { console.log(`exists ${Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8")))).publicKey.toBase58()}`); process.exit(0); }
const kp = Keypair.generate();
fs.writeFileSync(f, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
console.log(`created ${kp.publicKey.toBase58()}`);
