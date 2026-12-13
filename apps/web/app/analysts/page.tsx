import { ReadAt } from "@/components/ReadAt";
import Link from "next/link";
import { listCalls, listDesks } from "@/lib/server/chain";
import { brier, deskRoi, shrunkWinRate, versusLine } from "@/lib/score";
import { OUTCOMES } from "@/lib/config";
import { analystName, cents, payoutIfWrong, usd } from "@/lib/copy";
import { Chip } from "@/components/Chip";
import { Term } from "@/components/Term";
import { LocalTime } from "@/components/Countdown";
import { statusText } from "@/lib/status";
import { councilCounts, passedOn } from "@/lib/server/passed";
import { PassedOn } from "@/components/PassedOn";

export const revalidate = 30;
export const metadata = { title: "Analysts: Precall" };

export default async function Analysts() {
  const [desks, calls] = await Promise.all([listDesks(), listCalls()]);
  const now = Math.floor(Date.now() / 1000);
  const passed = passedOn(now * 1000);
  return (
    <div className="space-y-8">
      <header className="max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-tight">Analysts</h1>
        <p className="mt-2 text-muted">
          Two <Term k="analyst">AI analysts</Term> use the same models, evidence and <Term k="checks">quality checks</Term>. Sharp publishes only when it sees a large edge over the market; Volume accepts a smaller one, so it publishes more. Both
          are scored only on settled picks, against the market price at the moment they published.
        </p>
        <div className="mt-2">
          <ReadAt chainTs={now} councilAt={councilCounts().at} />
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        {desks.map((d) => {
          const mine = calls.filter((c) => c.deskId === d.id).sort((x, y) => y.lockTs - x.lockTs);
          const settled = mine.filter((c) => c.result !== "none");
          const v = versusLine(settled.map((c) => ({ confidenceBps: c.confidenceBps, line: c.line, pick: c.revealedOutcome, resolved: c.resolvedOutcome })));
          const paidBack = settled.reduce((a, c) => a + (c.result === "loss" || c.result === "noReveal" ? payoutIfWrong(c.bond, c.unlockPrice, c.unlockCount).total * c.unlockCount : c.result === "void" ? c.unlockPrice * c.unlockCount : 0), 0);
          const right = d.wins;
          const wrong = d.losses;
          const roi = deskRoi(settled.map((c) => ({ result: c.result as "win" | "loss" | "noReveal" | "void", bondRaw: c.bond, unlockRaw: c.unlockPrice, unlockCount: c.unlockCount })));
          const shrunk = shrunkWinRate(right, wrong);
          return (
            <section key={d.id} aria-labelledby={`d-${d.id}`} className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <h2 id={`d-${d.id}`} className="text-xl font-semibold">
                {analystName(d.name)}
              </h2>
              <p className="mt-1 text-sm text-muted">{d.id === "sharp" ? "Publishes only with an edge of at least 6 points over the market." : "Publishes with an edge of at least 3 points over the market."}</p>
              {d.id === "sharp" && mine.length === 0 && (
                <p className="mt-2 text-sm">
                  0 calls in week one: its quality checks are strict by design;{" "}
                  <a className="underline" href={`#passed-${d.id}`}>
                    see the matches it passed on
                  </a>
                  .
                </p>
              )}

              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted">Picks</dt>
                  <dd className="figure text-2xl font-semibold">{mine.length}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Right / wrong</dt>
                  <dd className="figure text-2xl font-semibold">
                    {right} / {wrong}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-stake-text">Total staked</dt>
                  <dd className="figure text-2xl font-semibold">{usd(d.totalBonded)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Paid back</dt>
                  <dd className="figure text-2xl font-semibold">{usd(paidBack)}</dd>
                </div>
              </dl>
              <p className="mt-1 text-xs text-muted">USDC. Paid back = what unlockers were owed from the stake after wrong picks (and refunds when a match wasn&apos;t played).</p>

              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-xs text-muted">Return on settled stakes</dt>
                  <dd className="figure text-2xl font-semibold">{roi === null ? "–" : `${roi >= 0 ? "+" : ""}${(roi * 100).toFixed(1)}%`}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Win rate, small-sample shrunk</dt>
                  <dd className="figure text-2xl font-semibold">{shrunk === null ? "–" : `${(shrunk * 100).toFixed(0)}%`}</dd>
                </div>
              </dl>
              <p className="mt-1 text-xs text-muted">Return = what the desk kept (unlock revenue on wins) minus stakes lost on wrong picks, over total settled stakes. Shrunk win rate multiplies the raw rate by n/(n+4): with a handful of picks it shows how little the record yet proves.</p>

              <div className="mt-4 rounded-[var(--radius-control)] bg-paper p-3 text-sm">
                <p className="font-medium">
                  <Term k="calibration" />
                </p>
                {v.deskBrier === null || v.marketBrier === null ? (
                  <p className="mt-1 text-muted">No settled picks with a recorded market price yet.</p>
                ) : (
                  <p className="mt-1">
                    <span className="figure">{v.deskBrier.toFixed(2)}</span> for the analyst vs <span className="figure">{v.marketBrier.toFixed(2)}</span> for the market on the same {v.n} pick{v.n === 1 ? "" : "s"}.{" "}
                    <strong>{v.deskBrier < v.marketBrier ? "Better calibrated than the market so far." : "Not yet better than the market."}</strong> Lower is better; 0.25 is a coin flip. With {v.n} settled pick{v.n === 1 ? "" : "s"} this says very little.
                  </p>
                )}
              </div>

              {mine.length > 0 && (
                <ul className="mt-4 divide-y divide-line border-t border-line">
                  {mine.map((c) => {
                    const s = statusText(c, now);
                    const pick = c.revealedOutcome;
                    const mkt = c.line && pick !== null ? c.line[pick]! : null;
                    const hit = c.result !== "none" && c.resolvedOutcome !== null && c.resolvedOutcome <= 2 && pick !== null ? pick === c.resolvedOutcome : null;
                    return (
                      <li key={c.call} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                        <span>
                          <Link href={`/call/${c.call}`} prefetch={false} className="font-medium underline">
                            {c.label}
                          </Link>
                          <span className="block text-xs text-muted">
                            <LocalTime ts={c.lockTs} />
                          </span>
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                          {pick !== null ? (
                            <span className="num text-xs text-muted">
                              {OUTCOMES[pick]} · analyst {Math.round(c.confidenceBps / 100)}% · market {mkt !== null ? cents(mkt) : "–"}
                              {hit !== null && mkt !== null && <> · score {brier(c.confidenceBps / 10_000, hit).toFixed(2)} vs {brier(mkt, hit).toFixed(2)}</>}
                            </span>
                          ) : (
                            <span className="text-xs text-muted">Pick hidden until after kickoff</span>
                          )}
                          <Chip tone={s.tone} label={s.label} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              <h3 id={`passed-${d.id}`} className="mt-6 text-sm font-semibold">Passed on</h3>
              <p className="mb-2 text-xs text-muted">Studied and not picked. Shown after kickoff.</p>
              <PassedOn items={passed} desk={d.id === "sharp" ? "sharp" : "volume"} limit={8} />
            </section>
          );
        })}
      </div>
    </div>
  );
}
