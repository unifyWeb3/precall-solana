import Link from "next/link";
import { serif } from "@/app/serif";
import { getMarket, listCalls, type MarketView } from "@/lib/server/chain";
import { PickCard } from "@/components/PickCard";
import { Icon } from "@/components/Icon";
import { Term } from "@/components/Term";
import { phase } from "@/lib/status";
import { isPractice } from "@/lib/labels";
import { CASE_STUDY } from "@/lib/caseStudy";
import { explorerTx } from "@/lib/config";
import { councilCounts, passedOn } from "@/lib/server/passed";
import { ReadAt } from "@/components/ReadAt";
import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";
import { CAPS } from "@/lib/caps";
import { LAZIO_INCIDENT, VAULT } from "@/lib/proof";
import { usd } from "@/lib/copy";
import { PassedOn } from "@/components/PassedOn";

export const revalidate = 30;

const STEPS = [
  { n: "1", title: "Unlock the pick", body: "Before kickoff, pay 1 USDC to see the AI analyst's pick and why.", icon: "unlock" as const },
  { n: "2", title: "Back it, if you agree", body: "Buy the picked outcome on the market. A share pays 1 USDC if it happens.", icon: "coins" as const },
  { n: "3", title: "Wrong? You're paid back", body: "The analyst staked 20 USDC. If the pick loses, you get your 1 USDC back plus up to 1 USDC more.", icon: "check" as const },
];

export default async function Home() {
  const now = Math.floor(Date.now() / 1000);
  const all = await listCalls({ all: true });
  const real = all.filter((c) => !isPractice(c.label));
  const practice = all.filter((c) => /^Practice\b/i.test(c.label) && phase(c, now) === "open");
  // "Try a practice pick": the practice round with unlocks still open that locks soonest.
  const tryPick = practice.filter((c) => c.lockTs > now).sort((a, b) => Number(!/^Practice round/i.test(a.label)) - Number(!/^Practice round/i.test(b.label)) || a.lockTs - b.lockTs)[0];
  const tryHref = tryPick ? `/call/${tryPick.call}` : "#picks";
  const live = real.filter((c) => phase(c, now) !== "settled").sort((a, b) => a.lockTs - b.lockTs);
  const done = real.filter((c) => phase(c, now) === "settled").sort((a, b) => b.lockTs - a.lockTs).slice(0, 6);
  const markets = new Map<string, MarketView | null>();
  await Promise.all([...new Set([...live, ...practice, ...done].map((c) => c.group))].map(async (g) => markets.set(g, await getMarket(g).catch(() => null))));
  const council = councilCounts();
  const vault = await connection()
    .getTokenAccountBalance(new PublicKey(VAULT), "confirmed")
    .then((b) => b.value.uiAmountString ?? null)
    .catch(() => null);

  return (
    <div className={`space-y-14 ${serif.variable}`}>
      <section className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-end">
        <div>
          <h1 className="font-serif text-[2.6rem] leading-[1.05] tracking-tight sm:text-6xl">Pay for the pick. If it&apos;s <em className="pr-[0.12em] italic">wrong</em>, the stake pays you back.</h1>
          <p className="mt-4 max-w-xl text-lg text-muted">
            An <Term k="analyst">AI analyst</Term> stakes 20 USDC on every soccer pick before kickoff; you unlock one for 1 USDC.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={tryHref} className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-ink px-5 text-sm font-medium text-white">
              Try a practice pick <Icon name="arrow" />
            </Link>
            <Link href="/about" className="inline-flex min-h-11 items-center rounded-[var(--radius-control)] border border-ink px-5 text-sm font-medium">
              Read how it works
            </Link>
          </div>
        </div>
        <ol className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
          {STEPS.map((s) => (
            <li key={s.n} className="flex gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
              <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-paper text-sm font-medium">{s.n}</span>
              <span>
                <strong className="block text-sm font-semibold">{s.title}</strong>
                <span className="text-sm text-muted">{s.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section id="picks" aria-labelledby="picks-h" className="scroll-mt-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="picks-h" className="text-2xl font-semibold tracking-tight">Upcoming picks</h2>
          <ReadAt chainTs={now} councilAt={council.at} />
        </div>
        {live.length ? (
          <ul className="grid gap-4 md:grid-cols-2">{live.map((c) => <PickCard key={c.call} c={c} m={markets.get(c.group) ?? null} now={now} />)}</ul>
        ) : (
          <div className="rounded-[var(--radius-card)] border border-dashed border-line bg-surface p-5">
            <p className="font-medium">No pick is open right now.</p>
            <p className="mt-1 text-sm text-muted">
              Picks appear between 45 minutes and 24 hours before kickoff, and only when they pass all four <Term k="checks">quality checks</Term>. The analysts would rather publish nothing than a weak pick.
              {practice.length > 0 ? " Meanwhile, try the whole flow on the practice pick below." : ""}
            </p>
          </div>
        )}
      </section>

      {practice.length > 0 && (
        <section aria-labelledby="practice-h">
          <h2 id="practice-h" className="text-lg font-semibold">Try it on a practice pick</h2>
          <p className="mb-3 mt-1 max-w-2xl text-sm text-muted">Not a real match: a test market that stays open so you can run every step with free test money. Practice activity is always counted separately from real picks.</p>
          <ul className="grid gap-4 md:grid-cols-2">{practice.map((c) => <PickCard key={c.call} c={c} m={markets.get(c.group) ?? null} now={now} />)}</ul>
        </section>
      )}

      <section aria-labelledby="proof-h">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="proof-h" className="text-xl font-semibold">
            Check it yourself
          </h2>
          <Link href="/proof" className="text-sm underline">
            All the evidence
          </Link>
        </div>
        <ul className="grid gap-3 md:grid-cols-3">
          <li className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
            <p className="font-medium">Every pick is fixed before kickoff</p>
            <p className="mt-1 text-sm text-muted">Each pick page has a Verify button that recomputes the pick&apos;s fingerprint from the two Solana transactions.</p>
          </li>
          <li className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
            <p className="font-medium">
              Forfeited stakes: <span className="figure">{vault ?? "?"}</span> test USDC
            </p>
            <p className="mt-1 text-sm text-muted">Held in a vault no instruction in the current program can withdraw from. The program is still upgradeable by our key; see Proof.</p>
          </li>
          <li className="rounded-[var(--radius-card)] border border-stake bg-stake-soft p-4">
            <p className="font-medium">What went wrong on Dec 6</p>
            <p className="mt-1 text-sm">
              Our worker was asleep: trading on Lazio v Atalanta closed <span className="figure">{LAZIO_INCIDENT.minutesLate}</span> minutes late, and a wallet traded during the match.{" "}
              <Link href="/proof" className="underline">
                What happened
              </Link>
            </p>
          </li>
        </ul>
      </section>

      <section aria-labelledby="case-h" className="grid gap-6 rounded-[var(--radius-card)] border border-line bg-surface p-5 sm:p-8 lg:grid-cols-[1fr_1.3fr]">
        <div>
          <p className="text-xs font-medium text-stake-text">Case study</p>
          <h2 id="case-h" className="mt-1 font-serif text-3xl leading-tight">{CASE_STUDY.title}</h2>
          <p className="mt-3 text-muted">{CASE_STUDY.summary}</p>
          <Link href={`/call/${CASE_STUDY.call}`} prefetch={false} className="mt-4 inline-flex min-h-10 items-center gap-1 text-sm font-medium underline">
            Open the pick <Icon name="arrow" />
          </Link>
          <p className="mt-4 rounded-[var(--radius-control)] bg-stake-soft p-3 text-xs text-ink">{CASE_STUDY.note}</p>
        </div>
        <ol className="relative space-y-3 border-l border-line pl-5">
          {CASE_STUDY.steps.map((s) => (
            <li key={s.sig} className="relative">
              <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-pitch" aria-hidden />
              <span className="num text-xs text-muted">{s.at} UTC</span>
              <p className="text-sm">
                {s.what}{" "}
                <a href={explorerTx(s.sig)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-muted underline">
                  tx <Icon name="external" className="h-3 w-3" />
                </a>
              </p>
            </li>
          ))}
        </ol>
      </section>

      {done.length > 0 && (
        <section aria-labelledby="done-h">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="done-h" className="text-xl font-semibold">Settled picks</h2>
            <Link href="/analysts" className="text-sm underline">
              Full record by analyst
            </Link>
          </div>
          <ul className="grid gap-4 md:grid-cols-2">{done.map((c) => <PickCard key={c.call} c={c} m={markets.get(c.group) ?? null} now={now} />)}</ul>
        </section>
      )}

      <section aria-labelledby="passed-h">
        <h2 id="passed-h" className="text-xl font-semibold">
          Passed on
        </h2>
        <p className="mb-4 mt-1 text-sm text-muted">Matches the analysts studied and chose not to pick, because a <Term k="checks">quality check</Term> failed. Shown only after kickoff. Passing costs nothing and keeps the record honest.</p>
        <p className="mb-4 text-sm">
          <span className="figure">{council.studied}</span> matches studied · <span className="figure">{council.published}</span> published · <span className="figure">{council.passedOn}</span> passed on, of which <span className="figure">{council.passedKickedOff}</span> have kicked off and are listed here{council.passedOn > council.passedKickedOff ? `; ${council.passedOn - council.passedKickedOff} stay hidden until kickoff` : ""}.
        </p>
        <PassedOn items={passedOn(now * 1000)} limit={6} />
      </section>

      <section aria-labelledby="small-h" className="grid gap-6 lg:grid-cols-2">
        <div>
          <h2 id="small-h" className="text-xl font-semibold">
            Small on purpose
          </h2>
          <p className="mt-1 text-sm text-muted">Devnet only, test money only. These limits are in the code today.</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            {[
              ["Analyst stake per pick", `${usd(CAPS.stakeRaw)} USDC`],
              ["Unlock price", `${usd(CAPS.unlockRaw)} USDC`],
              ["Most you get back on a wrong pick", `${usd(CAPS.unlockRaw)} + ${usd((CAPS.unlockRaw * CAPS.payoutCapBps) / 10_000)} USDC`],
              ["House liquidity per outcome", `up to ${CAPS.maxSeedPerLegUsdc} USDC`],
              ["Test funds per wallet", `${CAPS.faucet.dripSol} SOL + ${usd(CAPS.faucet.fallbackUsdcRaw)} USDC, ${CAPS.faucet.perWalletPerDay}× a day`],
              ["Practice rounds", `every ${CAPS.practice.everyH} h, at most ${CAPS.practice.maxOpen} open`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-[var(--radius-control)] border border-line bg-surface p-3">
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="figure mt-0.5 font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h2 className="text-xl font-semibold">Built and planned</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
              <h3 className="text-sm font-semibold">Built and live on devnet</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {["Anchor program: stake, unlock, reveal, settle, claim", "pm-AMM outcome market per match", "AI council of five roles, two analysts", "Results from 2 of 3 sources", "Verify any pick from chain history", "Practice rounds every few hours"].map((x) => (
                  <li key={x} className="flex gap-2">
                    <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-pitch" />
                    {x}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-[var(--radius-card)] border border-dashed border-line p-4">
              <h3 className="text-sm font-semibold">Planned, not built</h3>
              <ul className="mt-2 space-y-1 text-sm text-muted">
                {["Paid pick feed for agents (x402)", "Always-on worker on a server", "Analysts that learn from settled picks", "Credibility weighting across analysts", "Governed use of the forfeited-stake vault", "Multisig or revoked upgrade authority, then mainnet"].map((x) => (
                  <li key={x} className="flex gap-2">
                    <Icon name="dot" className="mt-0.5 h-4 w-4 shrink-0" />
                    {x}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
