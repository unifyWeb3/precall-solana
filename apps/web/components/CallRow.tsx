import Link from "next/link";
import type { CallView, MarketView } from "@/lib/server/chain";
import { OUTCOMES } from "@/lib/config";
import { edgePts, fmtUsdc } from "@/lib/score";
import { gatesPassed, statusText } from "@/lib/status";
import { Chip } from "./Chip";

export function Line({ prices, label }: { prices: [number, number, number] | null; label: string }) {
  return (
    <div className="num text-sm">
      <span className="mr-2 text-xs text-muted">{label}</span>
      {prices ? OUTCOMES.map((o, i) => <span key={o} className="mr-3">{o} {(prices[i]! * 100).toFixed(0)}%</span>) : <span className="text-muted">–</span>}
    </div>
  );
}

export function EdgeCell({ c }: { c: CallView }) {
  const e = edgePts(c.confidenceBps, c.line, c.revealedOutcome);
  if (e !== null) return <span className="num">{e >= 0 ? "+" : ""}{e.toFixed(1)} pts vs market at publish</span>;
  if (!c.line) return <span className="text-muted">–</span>;
  return <span className="text-muted">Shown to unlockers now; public after the reveal</span>;
}

export function CallRow({ c, m, now }: { c: CallView; m: MarketView | null; now: number }) {
  const s = statusText(c, now);
  const g = gatesPassed(c.gatesBitmap);
  return (
    <li className="rounded-lg border border-line bg-card p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link href={`/call/${c.call}`} className="text-base font-semibold hover:underline">
          {c.label}
        </Link>
        <span className="num text-sm text-muted">{new Date(c.lockTs * 1000).toUTCString().slice(0, 22)} UTC</span>
        <Chip tone={s.tone} label={s.label} />
        <span className="text-sm text-muted">{s.detail}</span>
      </div>
      <div className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <Line prices={m?.prices ?? null} label="Market now" />
        <Line prices={c.line} label="Line at publish" />
        <div>
          <span className="mr-2 text-xs text-muted">Desk</span>
          {c.deskName} · confidence <span className="num">{(c.confidenceBps / 100).toFixed(0)}%</span>
        </div>
        <div>
          <span className="mr-2 text-xs text-muted">Edge</span>
          <EdgeCell c={c} />
        </div>
        <div>
          <span className="mr-2 text-xs text-muted">At stake</span>
          <span className="num">{fmtUsdc(c.bond)}</span> bond · unlock <span className="num">{fmtUsdc(c.unlockPrice)}</span> · <span className="num">{c.unlockCount}</span> unlocked
        </div>
        <div>
          <span className="mr-2 text-xs text-muted">Gates</span>
          {g === null ? <span className="text-muted">–</span> : `${g.length}/4 passed (${g.join(", ")})`}
        </div>
      </div>
      <div className="mt-3">
        <Link href={`/call/${c.call}`} className="inline-block rounded-md bg-pitch px-3 py-1.5 text-sm font-medium text-white">
          {s.tone === "open" ? "Unlock and tail" : "Open call"}
        </Link>
      </div>
    </li>
  );
}
