// External heartbeat check (cron / systemd timer every 5 min): if research/HEARTBEAT.json is older
// than 10 min, mark it CRITICAL in research/STATUS.md and send a Telegram alert. Exit 1 if stale.
import "dotenv/config";
import path from "node:path";
import { watchdog, writeWatchdog } from "../apps/worker/src/crank/reveal.ts";
import { alert } from "../apps/worker/src/runtime/alerts.ts";
import { readHeartbeat, STALE_MS } from "../apps/worker/src/runtime/heartbeat.ts";
import { conn } from "./rpc.ts";

const hb = readHeartbeat();
const age = hb ? Date.now() - Date.parse(hb.last_tick_at) : Infinity;
if (age <= STALE_MS) {
  console.log(`heartbeat ok: ${Math.round(age / 1000)}s old (tick ${hb!.tick}, ${hb!.holder})`);
  process.exit(0);
}
const msg = hb ? `worker heartbeat is ${Math.round(age / 60_000)} min old (last tick ${hb.last_tick_at}); the worker loop is down` : "no worker heartbeat file; the worker loop has never run here";
const hits = await watchdog(conn()).catch(() => []);
writeWatchdog(path.resolve(import.meta.dirname, "../research/STATUS.md"), hits, new Date(), [msg]);
console.log(`CRITICAL ${msg}; alert ${await alert("heartbeat-stale", msg)}`);
for (const h of hits) await alert(`unrevealed:${h.call}`, `CRITICAL call ${h.call} not revealed, deadline ${h.revealDeadline} (${h.minutesLeft} min); worker loop is down`);
process.exit(1);
