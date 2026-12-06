// Publish windows (PUBLISH_WINDOWS in .env, e.g. "2026-12-04T21:30Z/2026-12-04T23:00Z,..."):
// inside a window the loop launches ONE council run as a separate process (funnel refresh on live
// ESPN, then run-council.ts, which takes the "markets" lease), so a long council run never delays
// the reveal crank. A ledger (run/publish-windows.json) records each launch; a window is never
// relaunched automatically, so a crashed run cannot create duplicate markets: it is flagged
// CRITICAL for a manual look instead.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { RUN_DIR } from "../runtime/lease.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const LEDGER = path.join(RUN_DIR, "publish-windows.json");
const LOG_DIR = path.join(ROOT, "logs");

interface Entry {
  window: string;
  pid: number;
  startedAt: string;
  log: string;
  exitCode?: number | null;
  finishedAt?: string;
}
type Ledger = Record<string, Entry>;
const read = (): Ledger => (fs.existsSync(LEDGER) ? (JSON.parse(fs.readFileSync(LEDGER, "utf8")) as Ledger) : {});
const write = (l: Ledger) => fs.writeFileSync(LEDGER, JSON.stringify(l, null, 2) + "\n");
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export function parseWindows(spec = process.env.PUBLISH_WINDOWS ?? ""): { key: string; start: number; end: number }[] {
  return spec
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => {
      const [a, b] = w.split("/");
      const start = Date.parse(a!.replace(/Z?$/, "Z").replace(/T(\d\d:\d\d)Z$/, "T$1:00Z"));
      const end = Date.parse(b!.replace(/Z?$/, "Z").replace(/T(\d\d:\d\d)Z$/, "T$1:00Z"));
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error(`bad PUBLISH_WINDOWS entry "${w}"`);
      return { key: w, start, end };
    });
}

/** Returns a one-line status; critical lines are prefixed CRITICAL. */
export function publishJob(opts: { beforeLaunch: () => void; now?: number }): string {
  const now = opts.now ?? Date.now();
  const ledger = read();
  const out: string[] = [];
  // Report on earlier launches.
  for (const e of Object.values(ledger)) {
    if (e.finishedAt) continue;
    if (alive(e.pid)) out.push(`window ${e.window}: council run pid ${e.pid} running since ${e.startedAt}`);
    else {
      const tail = fs.existsSync(e.log) ? fs.readFileSync(e.log, "utf8").trim().split("\n").slice(-1)[0] ?? "" : "";
      e.finishedAt = new Date(now).toISOString();
      e.exitCode = /"published"/.test(tail) ? 0 : 1;
      out.push(`${e.exitCode === 0 ? "" : "CRITICAL "}window ${e.window}: council run finished (${e.exitCode === 0 ? "ok" : "no summary line: check " + e.log}) ${tail.slice(0, 160)}`);
    }
  }
  const w = parseWindows().find((x) => now >= x.start && now < x.end);
  if (w && !ledger[w.key]) {
    opts.beforeLaunch();
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const log = path.join(LOG_DIR, `council-${new Date(now).toISOString().replace(/[:.]/g, "-")}.log`);
    const fd = fs.openSync(log, "a");
    const tsx = path.join(ROOT, "node_modules/.bin/tsx");
    // funnel refresh first (code-only gates on live ESPN), then council + publish.
    const child = spawn("sh", ["-c", `"${tsx}" apps/worker/src/bin/funnel.ts${process.env.FUNNEL_FINISH_BEFORE ? ` --finish-before ${process.env.FUNNEL_FINISH_BEFORE}` : ""} && "${tsx}" apps/worker/src/bin/run-council.ts`], { cwd: ROOT, detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, PUBLISH_WINDOW_END: new Date(w.end).toISOString() } });
    child.unref();
    ledger[w.key] = { window: w.key, pid: child.pid!, startedAt: new Date(now).toISOString(), log };
    out.push(`window ${w.key}: launched council run pid ${child.pid}, log ${path.relative(ROOT, log)}`);
  } else if (!w) out.push(parseWindows().length ? "no publish window open" : "PUBLISH_WINDOWS unset");
  write(ledger);
  return out.join("; ");
}
