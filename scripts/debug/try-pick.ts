// Exercises the web /api/pick rule against a running web server (default http://localhost:3100):
// demo-user signs the pick message for each rehearsal call; also checks the denials.
// Prints only status codes, the outcome index and error strings (no reasoning text).
import "dotenv/config";
import fs from "node:fs";
import crypto from "node:crypto";
import { Keypair } from "@solana/web3.js";
import { utils } from "@anchor-lang/core";
import { loadKey } from "../keys.ts";

const BASE = process.env.WEB_BASE ?? "http://localhost:3100";
const file = fs.readdirSync("research/evidence").filter((f) => f.startsWith("rehearsal-")).sort().pop()!;
const rep = JSON.parse(fs.readFileSync(`research/evidence/${file}`, "utf8"));
const msg = (call: string, wallet: string, issued: string) => `Precall: show me the pick I unlocked\ncall: ${call}\nwallet: ${wallet}\nissued: ${issued}\nThis signature costs nothing and moves no funds.`;
async function ask(kp: Keypair, call: string, issued = new Date().toISOString(), tamper = false) {
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(kp.secretKey.subarray(0, 32))]), format: "der", type: "pkcs8" });
  const sig = new Uint8Array(crypto.sign(null, Buffer.from(msg(call, kp.publicKey.toBase58(), issued)), key));
  if (tamper) sig[0] ^= 1;
  const r = await fetch(`${BASE}/api/pick`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call, wallet: kp.publicKey.toBase58(), issuedAt: issued, signature: utils.bytes.bs58.encode(sig) }) });
  const j = (await r.json()) as { outcome?: number; error?: string };
  return `${r.status} cache=${r.headers.get("cache-control")} ${j.error ?? `outcome=${j.outcome}`}`;
}
const demo = loadKey("demo-user");
const only = process.argv.slice(2);
const targets = only.length ? [{ label: "call", expect: null, decisions: only.map((call) => ({ call })) }] : rep.reports;
for (const r of targets) for (const d of r.decisions ?? []) {
  if (!d.call) continue;
  console.log(r.label.slice(0, 40), d.call.slice(0, 8), "planned pick:", r.expect ? JSON.stringify(r.expect) : "?");
  console.log("  demo-user fresh:      ", await ask(demo, d.call));
  console.log("  demo-user stale 6min: ", await ask(demo, d.call, new Date(Date.now() - 6 * 60_000).toISOString()));
  console.log("  bad signature:        ", await ask(demo, d.call, undefined, true));
  console.log("  never-unlocked wallet:", await ask(Keypair.generate(), d.call));
}
process.exit(0);
