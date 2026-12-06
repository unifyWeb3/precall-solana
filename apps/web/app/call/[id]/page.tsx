import Link from "next/link";
import { notFound } from "next/navigation";
import { getCall, getMarket, getResultMemo } from "@/lib/server/chain";
import { CallActions } from "@/components/CallActions";
import { Chip } from "@/components/Chip";
import { EdgeCell } from "@/components/CallRow";
import { CALL_NOTES, explorerAccount, explorerTx, OUTCOMES, U } from "@/lib/config";
import { fmtUsdc } from "@/lib/score";
import { GATE_NAMES, gatesPassed, statusText } from "@/lib/status";

export const dynamic = "force-dynamic";

const GATE_RULE: Record<(typeof GATE_NAMES)[number], string> = {
  Timing: "published 45 min to 24 h before kickoff",
  Liquidity: "a 10 USDC trade moves the price at most 5 points at kickoff",
  Evidence: "odds, form and squads present; 3 of 4 council roles agree; no unanswered skeptic veto",
  Confidence: "confidence within the desk range (Sharp 40-90%, Volume 35-90%) and a minimum edge over the market line (Sharp 6 pts, Volume 3 pts)",
};
const SOURCE_NAME: Record<string, string> = { espn: "ESPN", livescore: "LiveScore", "football-data": "football-data.org" };
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCall(id);
  if (!c) notFound();
  const m = await getMarket(c.group).catch(() => null);
  const result = m?.resolved ? await getResultMemo(c.group).catch(() => null) : null;
  const now = Math.floor(Date.now() / 1000);
  const s = statusText(c, now);
  const g = gatesPassed(c.gatesBitmap);
  const price = c.unlockPrice / U;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <div className="space-y-1 lg:col-span-2">
        <p className="text-sm">
          <Link href="/" className="text-muted hover:underline">
            ← Today
          </Link>
        </p>
        <h1 className="text-2xl font-semibold">{c.label}</h1>
        <p className="num text-sm text-muted">Kickoff {new Date(c.lockTs * 1000).toUTCString().slice(0, 22)} UTC · {c.deskName} desk</p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Chip tone={s.tone} label={s.label} />
          <span className="text-sm text-muted">{s.detail}</span>
        </div>
        <dl className="num mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Bond at stake", fmtUsdc(c.bond)],
            ["Unlock", fmtUsdc(c.unlockPrice)],
            ["Desk confidence", `${(c.confidenceBps / 100).toFixed(0)}%`],
            ["Unlocked by", `${c.unlockCount} wallet${c.unlockCount === 1 ? "" : "s"}`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-line bg-card px-3 py-2">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="text-base font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      {CALL_NOTES[c.call] && (
        <p role="note" className="rounded-lg border border-warn bg-card p-3 text-sm lg:col-span-2">
          <strong>Note:</strong> {CALL_NOTES[c.call]}
        </p>
      )}

      {/* The action panel comes first on phones, beside the details on wide screens. */}
      <div className="lg:sticky lg:top-4 lg:order-2 lg:self-start">
        <CallActions c={c} legs={m?.legs ?? []} marketResolved={Boolean(m?.resolved)} marketEnd={m?.endTs ?? 0} />
      </div>

      <div className="space-y-4 lg:order-1">
        <section aria-labelledby="stake-h" className="rounded-lg border border-line bg-card p-4">
          <h2 id="stake-h" className="font-semibold">What happens to the money</h2>
          <ul className="mt-2 space-y-1 text-sm">
            <li>
              <strong>Call right:</strong> the desk keeps its {fmtUsdc(c.bond)} bond and the unlock fees.
            </li>
            <li>
              <strong>Call wrong or never revealed:</strong> each unlocker gets {price} USDC back plus up to {price} USDC more from the bond. Half the bond is reserved for unlockers, the other half goes to insurance.
            </li>
            <li>
              <strong>Match not played:</strong> everyone is refunded.
            </li>
          </ul>
        </section>

        <section aria-labelledby="line-h" className="rounded-lg border border-line bg-card p-4">
          <h2 id="line-h" className="font-semibold">Against the market</h2>
          <table className="num mt-2 w-full text-left text-sm">
            <caption className="sr-only">pm-AMM prices for each outcome</caption>
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 font-normal">pm-AMM price</th>
                {OUTCOMES.map((o) => (
                  <th key={o} className="font-normal">
                    {o}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-line">
                <th scope="row" className="py-1 font-normal text-muted">
                  When published
                </th>
                {OUTCOMES.map((o, i) => (
                  <td key={o}>{c.line ? pct(c.line[i]!) : "–"}</td>
                ))}
              </tr>
              <tr className="border-t border-line">
                <th scope="row" className="py-1 font-normal text-muted">
                  {m?.resolved ? "Final" : m?.prices ? "Now" : "Now (trading closed)"}
                </th>
                {OUTCOMES.map((o, i) => (
                  <td key={o}>{m?.resolved ? (m.winningLeg === i ? "100%" : "0%") : m?.prices ? pct(m.prices[i]!) : "–"}</td>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="mt-2 text-sm">
            <span className="mr-2 text-xs text-muted">Edge</span>
            <EdgeCell c={c} />
          </p>
          <p className="mt-1 text-xs text-muted">Edge = desk confidence minus the market price of the called outcome when the call was published. That line is stored on chain in the call&apos;s permanent record.</p>
        </section>

        <section aria-labelledby="gates-h" className="rounded-lg border border-line bg-card p-4">
          <h2 id="gates-h" className="font-semibold">Gates, checked in code (not by the model)</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {GATE_NAMES.map((n) => {
              const ok = g?.includes(n);
              return (
                <li key={n}>
                  <span aria-hidden>{g === null ? "·" : ok ? "✓" : "✕"}</span> <strong>{n}</strong>
                  {g !== null && <span className="sr-only">{ok ? " passed" : " failed"}</span>}: <span className="text-muted">{GATE_RULE[n]}</span>
                </li>
              );
            })}
          </ul>
        </section>

        {result && (
          <section aria-labelledby="result-h" className="rounded-lg border border-line bg-card p-4 text-sm">
            <h2 id="result-h" className="font-semibold">Result, and who confirmed it</h2>
            <p className="mt-1">
              {result.leg === 255 ? "Match not played: market cancelled, everyone refunded." : `${OUTCOMES[result.leg]} (${result.readings.find((r) => result.agreed.includes(r.source))?.score ?? "–"}).`}{" "}
              Resolved because <strong>{result.agreed.map((s) => SOURCE_NAME[s] ?? s).join(" and ")}</strong> agreed (the rule needs any two of three).
            </p>
            <ul className="num mt-2 space-y-1 text-xs text-muted">
              {result.readings.map((r) => (
                <li key={r.source}>
                  {result.agreed.includes(r.source) ? "✓" : "·"} {SOURCE_NAME[r.source] ?? r.source}: {r.state}
                  {r.score ? ` ${r.score}` : ""} · response sha256 {r.sha256.slice(0, 16)}…
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted">
              Recorded on chain by the resolver:{" "}
              <a className="underline" href={explorerTx(result.signature)} target="_blank" rel="noreferrer">
                memo transaction
              </a>
              .
            </p>
          </section>
        )}

        <section aria-labelledby="chain-h" className="rounded-lg border border-line bg-card p-4 text-sm">
          <h2 id="chain-h" className="font-semibold">On chain</h2>
          <ul className="mt-1 space-y-1">
            <li>
              Call account{" "}
              <a className="num underline" href={explorerAccount(c.call)} target="_blank" rel="noreferrer">
                {c.call.slice(0, 12)}…
              </a>{" "}
              holds the commitment: sha256 of the pick, a salt and the reasoning, fixed before kickoff.
            </li>
            <li>
              pm-AMM market{" "}
              <a className="num underline" href={explorerAccount(c.group)} target="_blank" rel="noreferrer">
                {c.group.slice(0, 12)}…
              </a>
              {m?.resolved && <> · resolved: {m.winningLeg === 255 ? "cancelled" : OUTCOMES[m.winningLeg ?? 0]}</>}
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
