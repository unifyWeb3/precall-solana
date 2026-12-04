// Worker log: stdout + logs/worker.log, secrets redacted.
import fs from "node:fs";
import path from "node:path";

export const LOG_DIR = path.resolve(import.meta.dirname, "../../../../logs");
const FILE = path.join(LOG_DIR, "worker.log");
fs.mkdirSync(LOG_DIR, { recursive: true });

export const redact = (s: string) =>
  s
    .replace(/api-key=[A-Za-z0-9-]+/g, "api-key=REDACTED")
    .replace(/nvapi-[A-Za-z0-9_-]+/g, "nvapi-REDACTED")
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, "botREDACTED");

let tag = "";
export const setLogTag = (t: string) => (tag = t);
export function log(level: "INFO" | "WARN" | "ERROR" | "CRITICAL", msg: string): void {
  const line = redact(`${new Date().toISOString()} ${level.padEnd(8)} [${tag}] ${msg}`);
  console.log(line);
  fs.appendFileSync(FILE, line + "\n");
}
