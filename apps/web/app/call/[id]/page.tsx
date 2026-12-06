import Link from "next/link";
import { notFound } from "next/navigation";
import { getCall, getMarket } from "@/lib/server/chain";
import { CallActions } from "@/components/CallActions";
import { Chip } from "@/components/Chip";
import { EdgeCell, Line } from "@/components/CallRow";
import { explorerAccount, OUTCOMES } from "@/lib/config";
import { fmtUsdc } from "@/lib/score";
import { gatesPassed, statusText } from "@/lib/status";

export const dynamic = "force-dynamic";

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCall(id);
  if (!c) notFound();
  const m = await getMarket(c.group).catch(() => null);
  const now = Math.floor(Date.now() / 1000);
  const s = statusText(c, now);
  const g = gatesPassed(c.gatesBitmap);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <div className="space-y-4">
        <p className="text-sm">
          <Link href="/" className="text-muted hover:underline">
            ← Today
          </Link>
        </p>
        <div>
          <h1 className="text-2xl font-semibold">{c.label}</h1>
          <p className="num mt-1 text-sm text-muted">Kickoff {new Date(c.lockTs * 1000).toUTCString().slice(0, 22)} UTC · desk {c.deskName}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Chip tone={s.tone} label={s.label} />
            <span className="text-sm text-muted">{s.detail}</span>
          </div>
        </div>

        <section aria-labelledby="stake-h" className="rounded-lg border border-line bg-card p-4">
          <h2 id="stake-h" className="font-semibold">Money at stake</h2>
          <p className="mt-1 text-sm">
            The desk locked a <strong className="num">{fmtUsdc(c.bond)}</strong> bond behind this call. Unlock costs <span className="num">{fmtUsdc(c.unlockPrice)}</span>. If the call is wrong (or never revealed), every unlocker gets the unlock price back plus up to the same
            amount again from the bond (half the bond is reserved for unlockers; the other half goes to insurance). <span className="num">{c.unlockCount}</span> wallet{c.unlockCount === 1 ? "" : "s"} unlocked.
          </p>
        </section>

        <section aria-labelledby="line-h" className="rounded-lg border border-line bg-card p-4">
          <h2 id="line-h" className="font-semibold">Against the market</h2>
          <div className="mt-2 space-y-1">
            <Line prices={c.line} label="pm-AMM line when the call was published" />
            <Line prices={m?.prices ?? null} label="pm-AMM now" />
            <div className="text-sm">
              <span className="mr-2 text-xs text-muted">Desk confidence</span>
              <span className="num">{(c.confidenceBps / 100).toFixed(0)}%</span> on its pick
            </div>
            <div className="text-sm">
              <span className="mr-2 text-xs text-muted">Edge</span>
              <EdgeCell c={c} />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">Edge = desk confidence minus the market price of the called outcome at publish. The line is recorded on chain in the call&apos;s permanent record.</p>
        </section>

        <section aria-labelledby="gates-h" className="rounded-lg border border-line bg-card p-4">
          <h2 id="gates-h" className="font-semibold">Gates (checked in code, not by the model)</h2>
          <p className="mt-1 text-sm">{g === null ? "–" : `${g.length} of 4 passed: ${g.join(", ")}.`} Timing (45 min to 24 h before kickoff), liquidity (a 10 USDC trade moves the price at most 5 points at kickoff), evidence (odds, form, squads present), confidence (3 of 4 council roles agree, no unanswered skeptic veto, minimum edge over the market: Sharp 6 pts, Volume 3 pts).</p>
        </section>

        <section aria-labelledby="chain-h" className="rounded-lg border border-line bg-card p-4 text-sm">
          <h2 id="chain-h" className="font-semibold">On chain</h2>
          <ul className="mt-1 space-y-1">
            <li>
              Call account <a className="num underline" href={explorerAccount(c.call)} target="_blank" rel="noreferrer">{c.call.slice(0, 12)}…</a> (commitment = sha256 of pick, salt and reasoning)
            </li>
            <li>
              pm-AMM group <a className="num underline" href={explorerAccount(c.group)} target="_blank" rel="noreferrer">{c.group.slice(0, 12)}…</a>
              {m?.resolved && <> · resolved: {m.winningLeg === 255 ? "cancelled" : OUTCOMES[m.winningLeg ?? 0]}</>}
            </li>
          </ul>
        </section>
      </div>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <CallActions c={c} legs={m?.legs ?? []} marketResolved={Boolean(m?.resolved)} marketEnd={m?.endTs ?? 0} />
      </div>
    </div>
  );
}
