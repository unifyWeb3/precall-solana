import { WorkerBanner, WORKER_STALE_SECS } from "@/components/WorkerBanner";
import Link from "next/link";
import { getHeartbeat, getMarket, listCalls } from "@/lib/server/chain";
import { PM_AMM_PROGRAM_ID, PRECALL_PROGRAM_ID, USDC_MINT, explorerAccount, explorerTx } from "@/lib/config";
import { WITHDRAW_AFTER_LOCK_SECS, dur, phase } from "@/lib/status";
import { isPractice } from "@/lib/labels";
import { Icon } from "@/components/Icon";
import { ReadAt } from "@/components/ReadAt";

export const dynamic = "force-dynamic";
export const metadata = { title: "System status: Precall" };

const STALE_SECS = WORKER_STALE_SECS; // heartbeat every 10 min; same threshold as the site-wide banner
const utc = (t: number) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export default async function Status() {
  const now = Math.floor(Date.now() / 1000);
  const [hb, calls] = await Promise.all([getHeartbeat().catch(() => null), listCalls({ all: true }).catch(() => null)]);
  const live = hb !== null && now - hb.at < STALE_SECS;
  const open = (calls ?? []).filter((c) => phase(c, now) !== "settled" && !c.closed);
  const deadlines: { at: number; what: string; call: string; label: string }[] = [];
  const practice: { at: number; what: string; call: string; label: string }[] = [];
  await Promise.all(
    open.map(async (c) => {
      const m = await getMarket(c.group).catch(() => null);
      const label = isPractice(c.label) ? `${c.label}` : c.label;
      if (isPractice(c.label)) {
        // Practice rounds: one line each at most (their next step), so real deadlines stay on top.
        const next = now < c.lockTs ? { at: c.lockTs, what: "Practice: unlocks close" } : m && !m.resolved && now < m.endTs ? { at: m.endTs, what: "Practice: result from the block hash" } : null;
        if (next) practice.push({ ...next, call: c.call, label });
        return;
      }
      if (now < c.lockTs) deadlines.push({ at: c.lockTs, what: "Unlocks close (kickoff)", call: c.call, label });
      if (now < c.lockTs + WITHDRAW_AFTER_LOCK_SECS) deadlines.push({ at: c.lockTs + WITHDRAW_AFTER_LOCK_SECS, what: "Trading closes, then the pick is revealed", call: c.call, label });
      if (m && !m.resolved && now < m.endTs) deadlines.push({ at: m.endTs, what: "Market ends; result checked against 3 sources", call: c.call, label });
    }),
  );
  deadlines.sort((a, b) => a.at - b.at);
  practice.sort((a, b) => a.at - b.at);

  return (
    <div className="max-w-3xl space-y-8">
      <WorkerBanner />
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">System status</h1>
        <div className="mt-2">
          <ReadAt chainTs={now} />
        </div>
      </header>

      <section aria-labelledby="hb-h" className={`rounded-[var(--radius-card)] border bg-surface p-5 ${live ? "border-pitch/50" : "border-loss/50"}`}>
        <h2 id="hb-h" className="flex items-center gap-2 font-semibold">
          <Icon name={live ? "check" : "x"} className={`h-5 w-5 ${live ? "text-pitch" : "text-loss"}`} />
          Worker {live ? "running" : hb ? "not heard from recently" : "no heartbeat found"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          The worker closes trading, reveals picks, records results and pays out. It sends a public heartbeat on chain every 10 minutes.
          {!live && " While it is down, unlocking and backing still work; closing, revealing and payouts wait until it is back."}
        </p>
        {hb && (
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Last heartbeat</dt>
              <dd className="num">
                {utc(hb.at)} <span className="text-muted">({dur(now - hb.at)} ago)</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Last tick</dt>
              <dd className="num">
                #{hb.tick}{" "}
                <a className="text-xs underline" href={explorerTx(hb.signature)} target="_blank" rel="noreferrer">
                  on chain
                </a>
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section aria-labelledby="dl-h">
        <h2 id="dl-h" className="text-xl font-semibold">
          Next deadlines
        </h2>
        {calls === null ? (
          <p className="mt-2 text-sm text-loss">Couldn&apos;t read the picks from Solana devnet just now. Refresh in a moment.</p>
        ) : deadlines.length ? (
          <ul className="mt-3 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {deadlines.slice(0, 8).map((d) => (
              <li key={`${d.call}-${d.what}`} className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm">
                <span>
                  <strong className="font-medium">{d.what}</strong>
                  <Link href={`/call/${d.call}`} prefetch={false} className="block text-xs text-muted underline">
                    {d.label}
                  </Link>
                </span>
                <span className="num text-right">
                  {utc(d.at)}
                  <span className="block text-xs text-muted">in {dur(d.at - now)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">No open real picks, so nothing is due.</p>
        )}
        {practice.length > 0 && (
          <p className="mt-3 text-xs text-muted">
            Practice rounds (random result, not a real match):{" "}
            {practice.slice(0, 2).map((d, i) => (
              <span key={d.call}>
                {i > 0 && " · "}
                <Link className="underline" href={`/call/${d.call}`} prefetch={false}>
                  {d.what.replace("Practice: ", "")}
                </Link>{" "}
                <span className="num">{utc(d.at)}</span>
              </span>
            ))}
          </p>
        )}
      </section>

      <section aria-labelledby="ids-h">
        <h2 id="ids-h" className="text-xl font-semibold">
          Addresses
        </h2>
        <ul className="num mt-3 space-y-2 break-all text-sm">
          {[
            ["Precall program", PRECALL_PROGRAM_ID.toBase58()],
            ["pm-AMM program", PM_AMM_PROGRAM_ID.toBase58()],
            ["Test USDC mint", USDC_MINT.toBase58()],
          ].map(([k, v]) => (
            <li key={k}>
              <span className="block text-xs text-muted">{k}</span>
              <a className="underline" href={explorerAccount(v!)} target="_blank" rel="noreferrer">
                {v}
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm">
          <a className="underline" href="https://github.com/unifyWeb3/precall-solana">
            Source code
          </a>{" "}
          ·{" "}
          <Link className="underline" href="/api/v1/calls">
            Public API
          </Link>{" "}
          · <Link className="underline" href="/traction">Traction</Link>
        </p>
      </section>
    </div>
  );
}
