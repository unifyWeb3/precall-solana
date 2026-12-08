// Shown when the worker's on-chain heartbeat (sent every 10 min) is older than 15 minutes, or missing.
// Server component; the heartbeat read is cached 30 s per server instance. If the read itself fails we
// show nothing rather than claim the worker is down.
import { getHeartbeat } from "@/lib/server/chain";

export const WORKER_STALE_SECS = 15 * 60;
let cached: { at: number; hbAt: number | null } | null = null;

export async function workerHeartbeatAge(): Promise<number | null | "unknown"> {
  const now = Date.now();
  if (!cached || now - cached.at > 30_000) {
    try {
      const hb = await getHeartbeat();
      cached = { at: now, hbAt: hb ? hb.at : null };
    } catch {
      return "unknown";
    }
  }
  return cached.hbAt === null ? null : Math.floor(now / 1000) - cached.hbAt;
}

export async function WorkerBanner() {
  const age = await workerHeartbeatAge();
  if (age === "unknown" || (age !== null && age <= WORKER_STALE_SECS)) return null;
  return (
    <div role="status" className="rounded-[var(--radius-card)] border border-loss/50 bg-loss/10 px-4 py-3 text-sm">
      <strong>Our worker is offline.</strong> Trading close and claims resume when it&apos;s back.{" "}
      <a href="/status" className="underline">
        {age === null ? "No heartbeat found" : `Last heartbeat ${Math.round(age / 60)} min ago`}
      </a>
    </div>
  );
}
