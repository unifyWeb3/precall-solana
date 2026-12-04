// Telegram alerts (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in .env; skipped quietly if unset).
// The same alert key is re-sent at most every 30 min while the condition lasts.
import fs from "node:fs";
import path from "node:path";
import { RUN_DIR } from "./lease.ts";
import { log } from "./log.ts";

const STATE = path.join(RUN_DIR, "alerts.json");
const RESEND_MS = 30 * 60_000;

export async function alert(key: string, text: string): Promise<"sent" | "deduped" | "skipped" | "failed"> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return "skipped";
  const state = fs.existsSync(STATE) ? (JSON.parse(fs.readFileSync(STATE, "utf8")) as Record<string, number>) : {};
  if (state[key] && Date.now() - state[key]! < RESEND_MS) return "deduped";
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: `Precall worker: ${text}` }) });
    if (!res.ok) throw new Error(`telegram ${res.status}`);
    state[key] = Date.now();
    fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
    return "sent";
  } catch (e) {
    log("WARN", `alert ${key} not sent: ${(e as Error).message}`);
    return "failed";
  }
}
