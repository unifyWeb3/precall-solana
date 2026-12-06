import Link from "next/link";
import type { CallView, MarketView } from "@/lib/server/chain";
import { OUTCOMES } from "@/lib/config";
import { analystName, cents, usd } from "@/lib/copy";
import { edgePts } from "@/lib/score";
import { phase, statusText } from "@/lib/status";
import { isPractice, teamsOf } from "@/lib/labels";
import { Chip } from "./Chip";
import { Countdown, LocalTime } from "./Countdown";
import { Icon } from "./Icon";

/** One pick in a list: match, time, status, market prices in cents, the stake, and the next action. */
export function PickCard({ c, m, now }: { c: CallView; m: MarketView | null; now: number }) {
  const s = statusText(c, now);
  const p = phase(c, now);
  const teams = teamsOf(c.label);
  const names = teams ? [teams[0], "Draw", teams[1]] : OUTCOMES;
  const prices = m?.resolved ? null : (m?.prices ?? null);
  const e = edgePts(c.confidenceBps, c.line, c.revealedOutcome);
  return (
    <li className="relative rounded-[var(--radius-card)] border border-line bg-surface p-4 transition-colors hover:border-ink/30 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={s.tone} label={s.label} />
        {isPractice(c.label) && <Chip tone="practice" label="Practice: not a real match" />}
        <span className="text-xs text-muted">{analystName(c.deskName)}</span>
      </div>
      <h3 className="mt-2 text-lg font-semibold leading-snug">
        <Link href={`/call/${c.call}`} prefetch={false} className="after:absolute after:inset-0 after:rounded-[var(--radius-card)] hover:underline">
          {c.label}
        </Link>
      </h3>
      <p className="mt-0.5 text-sm text-muted">
        <LocalTime ts={c.lockTs} />
        {p === "open" && (
          <>
            {" · "}
            <span className="text-ink">
              closes <Countdown ts={c.lockTs} after="now" />
            </span>
          </>
        )}
      </p>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        {OUTCOMES.map((o, i) => {
          const won = m?.resolved && m.winningLeg === i;
          const isPick = c.revealedOutcome === i;
          return (
            <div key={o} className={`rounded-[var(--radius-control)] border px-1 py-2 ${isPick ? "border-ink" : "border-line"} ${prices ? "" : "bg-paper"}`}>
              <dt className="truncate px-1 text-[11px] text-muted">
                {names[i]}
                {isPick && <span className="font-medium text-ink"> · pick</span>}
              </dt>
              <dd className={`figure text-lg font-semibold ${prices ? "" : "text-muted"}`}>
                {prices ? cents(prices[i]!) : m?.resolved ? (won ? <span className="inline-flex items-center gap-1 text-pitch"><Icon name="check" className="h-4 w-4" />Won</span> : "–") : c.line ? cents(c.line[i]!) : "–"}
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="mt-1 text-[11px] text-muted">{prices ? "Market price now" : m?.resolved ? "Final result" : `Trading closed · prices shown are from when the pick was published`}</p>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-sm">
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1 text-stake-text">
            <Icon name="coins" className="h-4 w-4" />
            <span className="figure font-medium">{usd(c.bond)} USDC</span> stake
          </span>
          <span className="text-muted">
            Unlock <span className="num">{usd(c.unlockPrice)} USDC</span>
          </span>
          {e !== null && <span className="num text-muted">{(e >= 0 ? "+" : "") + e.toFixed(1)} pts edge</span>}
        </span>
        <span className="inline-flex min-h-10 items-center gap-1 rounded-[var(--radius-control)] bg-ink px-4 font-medium text-white" aria-hidden>
          {p === "open" ? "Unlock pick" : "View"}
          <Icon name="arrow" className="h-4 w-4" />
        </span>
      </div>
    </li>
  );
}
