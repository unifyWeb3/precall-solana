import { WorkerBanner } from "@/components/WorkerBanner";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCall, getClosingPrices, getMarket, getPracticeRound, getResultMemo } from "@/lib/server/chain";
import { PracticeRule } from "@/components/PracticeRule";
import { VerifyCall } from "@/components/VerifyCall";
import { CallActions } from "@/components/CallActions";
import { WalletReady } from "@/components/Providers";
import { Chip } from "@/components/Chip";
import { Icon } from "@/components/Icon";
import { Term } from "@/components/Term";
import { Countdown, LocalTime } from "@/components/Countdown";
import { PriceBoard, type BoardState } from "@/components/PriceBoard";
import { CALL_NOTES, PRECALL_PROGRAM_ID, explorerAccount, explorerTx, OUTCOMES } from "@/lib/config";
import { analystName, payoutIfWrong, usd } from "@/lib/copy";
import { GATE_NAMES, gatesPassed, statusText } from "@/lib/status";
import { isPractice, teamsOf } from "@/lib/labels";
import { suggestedSizeBps } from "@precall/sdk";

export const dynamic = "force-dynamic";

const CHECK_RULE: Record<(typeof GATE_NAMES)[number], [string, string]> = {
  Timing: ["Timing", "Published between 45 minutes and 24 hours before kickoff."],
  Liquidity: ["Market depth", "A 10 USDC trade moves the price by at most 5 points at kickoff."],
  Evidence: ["Evidence", "Odds, form and squad news present; at least 3 of 4 AI roles agree; no unanswered objection from the skeptic."],
  Confidence: ["Confidence", "Within the analyst's range, and clearly above the market price (edge of at least 6 points for Sharp, 3 for Volume)."],
};
const SOURCE_NAME: Record<string, string> = { espn: "ESPN", livescore: "LiveScore", "football-data": "football-data.org" };

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const c = await getCall((await params).id).catch(() => null);
  return { title: c ? `${c.label}: Precall` : "Pick not found: Precall" };
}

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCall(id);
  if (!c) notFound();
  const m = await getMarket(c.group).catch(() => null);
  const [result, closing] = await Promise.all([m?.resolved ? getResultMemo(c.group).catch(() => null) : null, m && !m.resolved && !m.prices ? getClosingPrices(c.group).catch(() => null) : null]);
  const now = Math.floor(Date.now() / 1000);
  const s = statusText(c, now);
  const g = gatesPassed(c.gatesBitmap);
  const practice = isPractice(c.label);
  const isRound = c.label.startsWith("Practice round");
  const round = isRound ? await getPracticeRound(c.call, c.group).catch(() => null) : null;
  const teams = teamsOf(c.label);
  const board: BoardState = !m ? { kind: "unknown" } : m.resolved ? { kind: "final", winningLeg: m.winningLeg ?? 255 } : m.prices ? { kind: "live", prices: m.prices } : { kind: "closed", last: closing?.prices ?? null, lastAt: closing?.ts ?? null };
  const wrong = payoutIfWrong(c.bond, c.unlockPrice, Math.max(c.unlockCount, 1));
  const wrongNext = payoutIfWrong(c.bond, c.unlockPrice, c.unlockCount + 1);
  // Size hint only once the pick is public: deriving it from the picked leg's price before reveal would leak the pick.
  const sizeHintBps = !practice && c.line && c.revealedOutcome !== null ? suggestedSizeBps(c.confidenceBps - Math.round(c.line[c.revealedOutcome]! * 10_000), c.confidenceBps, Math.round(c.line[c.revealedOutcome]! * 10_000)) : 0;
  const settled = c.result !== "none";

  return (
    <div className="space-y-6">
      <WorkerBanner />
      <header className="space-y-3">
        <Link href="/" className="inline-flex min-h-10 items-center gap-1 text-sm text-muted hover:text-ink">
          <Icon name="arrow" className="h-4 w-4 rotate-180" /> All picks
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone={s.tone} label={s.label} />
          {practice && <Chip tone="practice" label="Practice: not a real match" />}
          <Term k="pmamm" chip />
        </div>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{c.label}</h1>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
          <span>
            Kickoff <LocalTime ts={c.lockTs} />
          </span>
          {!settled && now < c.lockTs && (
            <span className="text-ink">
              Unlocks close <Countdown ts={c.lockTs} after="now" />
            </span>
          )}
          <span>
            {practice ? "Practice analyst (test market)" : <>By the <Term k="analyst">{analystName(c.deskName)}</Term></>}
          </span>
        </p>
        {!settled && now >= c.lockTs && <p className="text-sm text-muted">{s.detail}</p>}
        {settled && <p className="text-sm">{s.detail}</p>}
      </header>

      {isRound && m && <PracticeRule endTs={m.endTs} info={round} />}

      {CALL_NOTES[c.call] && (
        <p role="note" className="flex gap-2 rounded-[var(--radius-card)] border border-stake/60 bg-stake-soft p-3 text-sm">
          <Icon name="info" className="mt-0.5 h-4 w-4 text-stake-text" />
          <span>{CALL_NOTES[c.call]}</span>
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="lg:col-start-1 lg:row-start-1">
          <PriceBoard state={board} line={c.line} pick={c.revealedOutcome} teams={teams ?? undefined} />
        </div>

        <div className="lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <WalletReady fallback={<div className="h-64 rounded-[var(--radius-card)] border border-line bg-surface p-5" aria-label="Loading"><div className="skeleton h-5 w-32" /><div className="skeleton mt-4 h-11 w-full" /><div className="skeleton mt-3 h-3 w-48" /></div>}>
            <CallActions c={c} legs={m?.legs ?? []} prices={m?.prices ?? null} marketResolved={Boolean(m?.resolved)} winningLeg={m?.winningLeg ?? null} marketEnd={m?.endTs ?? 0} />
          </WalletReady>
        </div>

        <div className="space-y-4 lg:col-start-1 lg:row-start-2">
          <dl className="grid grid-cols-3 gap-2">
            <div className="rounded-[var(--radius-card)] border border-stake/60 bg-stake-soft p-3">
              <dt className="text-xs text-stake-text">
                <Term k="stake">Analyst&apos;s stake</Term>
              </dt>
              <dd className="figure mt-1 text-xl font-semibold">{usd(c.bond)} USDC</dd>
            </div>
            <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <dt className="text-xs text-muted">Unlock price</dt>
              <dd className="figure mt-1 text-xl font-semibold">{usd(c.unlockPrice)} USDC</dd>
            </div>
            <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <dt className="text-xs text-muted">Unlocked by</dt>
              <dd className="figure mt-1 text-xl font-semibold">
                {c.unlockCount} <span className="text-sm font-normal text-muted">wallet{c.unlockCount === 1 ? "" : "s"}</span>
              </dd>
            </div>
          </dl>

          <section aria-labelledby="wrong-h" className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
            <h2 id="wrong-h" className="font-semibold">What if it&apos;s wrong?</h2>
            <ul className="mt-3 divide-y divide-line text-sm">
              <li className="flex items-start justify-between gap-4 py-2">
                <span>
                  <strong>Pick wrong</strong>
                  <span className="block text-muted">Your unlock back, plus up to 1 USDC from the analyst&apos;s stake (never more than you paid). The analyst loses at least half the stake; whatever unlockers don&apos;t receive goes to the forfeited-stake vault.</span>
                </span>
                <span className="figure shrink-0 text-right font-semibold text-pitch">
                  {usd(settled ? wrong.total : wrongNext.total)} USDC
                  <span className="block text-xs font-normal text-muted">for {usd(c.unlockPrice)} paid</span>
                </span>
              </li>
              <li className="flex items-start justify-between gap-4 py-2">
                <span>
                  <strong>Pick right</strong>
                  <span className="block text-muted">You paid for a correct pick. The analyst keeps the stake and the unlock fees.</span>
                </span>
                <span className="num shrink-0 text-right">0 USDC back</span>
              </li>
              <li className="flex items-start justify-between gap-4 py-2">
                <span>
                  <strong>Match not played</strong>
                  <span className="block text-muted">Everyone is refunded.</span>
                </span>
                <span className="num shrink-0 text-right">{usd(c.unlockPrice)} USDC</span>
              </li>
            </ul>
            <p className="mt-2 text-xs text-muted">
              {settled ? `With ${c.unlockCount} unlocker${c.unlockCount === 1 ? "" : "s"}.` : `If you unlock now (${c.unlockCount + 1} unlockers). The share shrinks only past 10 unlockers.`} Backing the pick is separate: market shares pay 1 USDC each only if that outcome happens.
            </p>
            {sizeHintBps > 0 && (
              <p className="mt-2 text-xs text-muted">
                Model size hint: up to {(sizeHintBps / 100).toFixed(2).replace(/\.?0+$/, "")}% of bankroll for backing this pick (quarter-Kelly on the analyst&apos;s edge over the market price, capped at 5%). A sizing hint from the model&apos;s own numbers, not advice — your bankroll, your call.
              </p>
            )}
          </section>

          {result && (
            <section aria-labelledby="result-h" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm">
              <h2 id="result-h" className="font-semibold">Result</h2>
              <p className="mt-1">
                {result.leg === 255 ? "Match not played: the market was cancelled and everyone refunded." : `${OUTCOMES[result.leg]}, ${result.readings.find((r) => result.agreed.includes(r.source))?.score ?? ""}.`} Confirmed by {result.agreed.map((x) => SOURCE_NAME[x] ?? x).join(" and ")} (at least two of three independent sources must agree).
              </p>
            </section>
          )}

          <details className="group rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm">
            <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between font-semibold">
              Under the hood
              <Icon name="arrow" className="h-4 w-4 rotate-90 transition-transform group-open:-rotate-90" />
            </summary>
            <div className="mt-3 space-y-4">
              <div>
                <h3 className="font-medium">
                  <Term k="locked" />
                </h3>
                <p className="mt-1 text-muted">
                  The pick&apos;s fingerprint is stored in the{" "}
                  <a className="underline" href={explorerAccount(c.call)} target="_blank" rel="noreferrer">
                    pick account on Solana
                  </a>
                  . {c.revealed ? "It was revealed after kickoff and the program checked it against the fingerprint before accepting it." : "It is revealed after kickoff; the program rejects any reveal that doesn't match."}
                </p>
                <div className="mt-2">
                  <VerifyCall call={c.call} />
                </div>
              </div>
              {practice ? (
                <div>
                  <h3 className="font-medium">Practice pick</h3>
                  <p className="mt-1 text-muted">No AI analysis and no quality checks: this is a test market with a fixed pick, so you can try unlocking and backing with free test money. It is never counted with real picks, and its pick is not a forecast.</p>
                </div>
              ) : (
              <div>
                <h3 className="font-medium">
                  <Term k="checks" /> {g !== null && <span className="num font-normal text-muted">({g.length} of 4 passed)</span>}
                </h3>
                <ul className="mt-1 space-y-1">
                  {GATE_NAMES.map((n) => {
                    const ok = g?.includes(n);
                    return (
                      <li key={n} className="flex gap-2">
                        <Icon name={g === null ? "dot" : ok ? "check" : "x"} className={`mt-0.5 h-4 w-4 ${ok ? "text-pitch" : g === null ? "text-muted" : "text-loss"}`} />
                        <span>
                          <strong className="font-medium">{CHECK_RULE[n][0]}</strong>
                          <span className="sr-only">{g === null ? "" : ok ? " passed" : " failed"}</span>: <span className="text-muted">{CHECK_RULE[n][1]}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {g === null && <p className="mt-1 text-xs text-muted">The check results are kept on the live pick account, which is closed after settlement; a pick is only ever published with all four passed.</p>}
              </div>
              )}
              {result && (
                <div>
                  <h3 className="font-medium">Result sources</h3>
                  <ul className="num mt-1 space-y-1 text-xs text-muted">
                    {result.readings.map((r) => (
                      <li key={r.source}>
                        {result.agreed.includes(r.source) ? "Agreed" : "Other"} · {SOURCE_NAME[r.source] ?? r.source}: {r.state}
                        {r.score ? ` ${r.score}` : ""} · response sha256 {r.sha256.slice(0, 16)}…
                      </li>
                    ))}
                  </ul>
                  <a className="mt-1 inline-flex items-center gap-1 text-xs underline" href={explorerTx(result.signature)} target="_blank" rel="noreferrer">
                    Result recorded on chain <Icon name="external" className="h-3 w-3" />
                  </a>
                </div>
              )}
              {closing && (
                <p className="text-xs text-muted">
                  Last prices before trading closed were recorded{" "}
                  <a className="underline" href={explorerTx(closing.signature)} target="_blank" rel="noreferrer">
                    on chain
                  </a>
                  .
                </p>
              )}
              <ul className="num space-y-1 text-xs text-muted">
                <li>
                  Pick account{" "}
                  <a className="underline" href={explorerAccount(c.call)} target="_blank" rel="noreferrer">
                    {c.call}
                  </a>
                </li>
                <li>
                  pm-AMM market{" "}
                  <a className="underline" href={explorerAccount(c.group)} target="_blank" rel="noreferrer">
                    {c.group}
                  </a>
                </li>
                <li>
                  Precall program{" "}
                  <a className="underline" href={explorerAccount(PRECALL_PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
                    {PRECALL_PROGRAM_ID.toBase58()}
                  </a>
                </li>
              </ul>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
