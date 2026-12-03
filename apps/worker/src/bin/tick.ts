// One worker tick (run every few minutes by `pnpm worker:loop`):
// 1. Reveal watchdog: any unrevealed call within 2 h of (or past) its reveal deadline is written
//    as CRITICAL at the top of research/STATUS.md, every tick.
// 2. Reveal crank for the real desks (Sharp, Volume): at kickoff + 15 min withdraw treasury
//    liquidity, confirm on chain, then reveal (secret restored from backup if the local copy is gone).
// Test desks are driven by their own scripts (scripts/e2e.ts, scripts/reveal-backup-test.ts).
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey } from "@solana/web3.js";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { deskPda } from "../../../../packages/sdk/src/pda.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import { conn } from "../../../../scripts/rpc.ts";
import { watchdog, withdrawThenReveal, writeWatchdog } from "../crank/reveal.ts";
import { DESK_GATES } from "../council/gates.config.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const STATUS = path.join(ROOT, "research/STATUS.md");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const connection = conn();
const log = (what: string, sig: string) => {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | worker tick: ${what} | reveal crank | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
  console.log(`${what}: ${sig}`);
};

// 1) Watchdog first, so a crash below still leaves the warning in STATUS.md.
const hits = await watchdog(connection);
writeWatchdog(STATUS, hits);
for (const h of hits) console.log(`CRITICAL unrevealed call ${h.call}: deadline ${h.revealDeadline} (${h.minutesLeft} min)`);

// 2) Reveal crank, per real desk.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const reader: any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
for (const d of Object.values(DESK_GATES)) {
  const kp = loadKey(d.key);
  const desk = deskPda(kp.publicKey);
  const calls = await reader.account.call.all([{ memcmp: { offset: 8, bytes: desk.toBase58() } }]);
  for (const c of calls) {
    if (c.account.revealed || Object.keys(c.account.result)[0] !== "none") continue;
    try {
      const r = await withdrawThenReveal({ connection, mint: MINT, treasury: loadKey("treasury"), desk: kp, call: c.publicKey, log });
      console.log(`${d.name} ${c.publicKey.toBase58()}: ${r.status} ${r.detail}`);
    } catch (e) {
      console.log(`${d.name} ${c.publicKey.toBase58()}: ERROR ${(e as Error).message.slice(0, 200)}`);
    }
  }
}
process.exit(0);
