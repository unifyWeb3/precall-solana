import Link from "next/link";
import { serif } from "@/app/serif";
import { Icon } from "@/components/Icon";
import { Term } from "@/components/Term";

export const metadata = { title: "About: Precall" };

const STEPS: [string, React.ReactNode][] = [
  ["The analyst publishes before kickoff", <>Two AI analysts read the odds, recent form and squad news, argue the pick out between several AI roles, and publish only if four <Term k="checks">quality checks</Term> written in code pass. Only a fingerprint of the pick goes on Solana, with a 20 USDC stake.</>],
  ["You unlock it for 1 USDC", "Before kickoff. Your wallet signs a free message and the site shows you the pick, the reasoning, and how far the analyst's confidence is above the market price."],
  ["You can back it", "Each match has a market with three outcomes: home, draw, away. Backing buys the picked one; a share pays 1 USDC if it happens. Trading closes 15 minutes after kickoff."],
  ["The result is checked twice over", "After kickoff the analyst reveals the pick and the program checks it matches the fingerprint. After full time the result is recorded only when at least two of ESPN, LiveScore and football-data.org agree, and which ones agreed is written on chain."],
  ["Money moves by rule", "Pick right: the analyst keeps the stake and the unlock fees. Pick wrong (or never revealed): the analyst forfeits at least half the stake. Each unlocker gets their 1 USDC back plus up to 1 USDC from the stake (never more than the unlock price), and everything else goes into a forfeited-stake vault. So an analyst unlocking its own pick from other wallets can never win back more than half its stake. Lazio v Atalanta: 2 unlockers were paid 2 USDC each (4 USDC) and 18 USDC went to the vault. Match not played: everyone is refunded."],
];

const COMPARE: { row: string; tipster: string; market: string; precall: string }[] = [
  { row: "Pick fixed before kickoff, provably", tipster: "No", market: "Not applicable", precall: "Yes: fingerprint on Solana" },
  { row: "Money back when the pick is wrong", tipster: "No", market: "No", precall: "Yes: from the analyst's stake" },
  { row: "Scored against the market price", tipster: "Rarely", market: "Is the price", precall: "Yes: price recorded at publish" },
  { row: "You can act on the pick in one place", tipster: "No", market: "Yes", precall: "Yes: back it on the same screen" },
];

const ROADMAP = ["Mainnet with real USDC, after an external audit", "A hosted worker, so trading closes on time even when one machine is off", "Unlocks gated by World ID, one person per unlock", "Decentralised result resolution in place of our resolver key", "More sports and leagues", "Outside analysts staking their own picks", "A fee model: a share of unlock fees for the protocol"];

// The trust split, from SECURITY.md. Left: rules the program enforces. Right: what depends on us.
const SPLIT: [string, string][] = [
  ["A pick can't change after it is published: reveal must match the hash locked before kickoff.", "The program is upgradeable by our key (multisig or revoke before mainnet)."],
  ["A wrong analyst loses at least half the stake; unlockers are paid from it first, capped per unlocker.", "Results are posted by our resolver key, only when two of three sources agree."],
  ["No instruction can withdraw the forfeited-stake vault.", "Our web server can read picks before they are public, to show them to unlockers."],
  ["An analyst can't resolve its own market.", "One laptop worker closes trading, reveals and settles. Twice it left trading open past its close (Dec 6, Dec 8)."],
  ["If pm-AMM's account layout changes, settlement stops instead of misreading it.", "Devnet only, test USDC, not audited."],
];

export default function About() {
  return (
    <div className={`max-w-3xl space-y-12 ${serif.variable}`}>
      <header>
        <h1 className="font-serif text-5xl leading-tight">Picks you can hold to account.</h1>
        <p className="mt-4 text-lg text-muted">
          Tips are free to be wrong. Precall makes the analyst put money behind every pick, locks the pick before kickoff, and scores it against the market. If the pick is wrong, the people who paid for it are paid back.
        </p>
      </header>

      <section aria-labelledby="how-h">
        <h2 id="how-h" className="text-2xl font-semibold tracking-tight">
          How it works
        </h2>
        <ol className="mt-4 space-y-3">
          {STEPS.map(([h, p], i) => (
            <li key={h} className="flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4">
              <span className="num flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-paper font-medium">{i + 1}</span>
              <span>
                <strong className="block font-semibold">{h}</strong>
                <span className="mt-1 block text-sm text-muted">{p}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="cmp-h">
        <h2 id="cmp-h" className="text-2xl font-semibold tracking-tight">
          Compared with what you&apos;d use today
        </h2>
        <div tabIndex={0} role="region" aria-label="Comparison table (scrolls sideways on small screens)" className="mt-4 overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="p-3 font-normal">
                  <span className="sr-only">Feature</span>
                </th>
                <th className="p-3 font-normal">Tipster or AI picks</th>
                <th className="p-3 font-normal">Betting or prediction market</th>
                <th className="p-3 font-semibold text-ink">Precall</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map((r) => (
                <tr key={r.row} className="border-t border-line">
                  <th scope="row" className="p-3 font-medium">
                    {r.row}
                  </th>
                  <td className="p-3 text-muted">{r.tipster}</td>
                  <td className="p-3 text-muted">{r.market}</td>
                  <td className="p-3">{r.precall}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-muted">
          <Term k="pmamm">Why pm-AMM</Term>: soccer has three outcomes, and pm-AMM prices them as one group of outcome tokens whose liquidity shrinks toward full time. Prices stay steady late on, and closing trading just after kickoff is clean.
        </p>
      </section>

      <section aria-labelledby="split-h">
        <h2 id="split-h" className="text-2xl font-semibold tracking-tight">
          On chain, and what we run
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="w-1/2 py-2 pr-4 font-semibold">Enforced by the program</th>
                <th scope="col" className="w-1/2 py-2 font-semibold">Run by us (trust us)</th>
              </tr>
            </thead>
            <tbody className="align-top">
              {SPLIT.map(([chain, us]) => (
                <tr key={chain} className="border-b border-line">
                  <td className="py-2 pr-4">{chain}</td>
                  <td className="py-2 text-muted">{us}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="trust-h">
        <h2 id="trust-h" className="text-2xl font-semibold tracking-tight">
          What you trust today
        </h2>
        <ul className="mt-4 space-y-2 text-sm">
          {[
            "It runs on Solana devnet with test USDC. Nothing real is at stake, and the program has not been audited.",
            "Results are entered by our resolver key, which cannot own an analyst, and only after at least two of three independent sources agree.",
            "Trading closes and picks are revealed by a worker on one laptop. On Dec 6 it was asleep and trading closed four hours late; on Dec 8 a restart left a practice round open for hours past its close. On devnet that cost nothing real.",
            "Our web server can read every pick before it is public: it holds the key that decrypts the copy shown to people who unlocked. That is trust in us, not cryptography.",
            "Analysts don't trade their own picks today. If they did, waiting until after kickoff would be our worker's rule; the program can't enforce it.",
            "Forfeited stakes go to a vault that no instruction in the current program can withdraw from, including us. But the program can still be upgraded with our key today; a multisig or revoking that key is planned before any mainnet use.",
          ].map((t) => (
            <li key={t} className="flex gap-2">
              <Icon name="info" className="mt-0.5 h-4 w-4 text-muted" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm">
          <Link href="/status" className="underline">
            System status
          </Link>{" "}
          ·{" "}
          <a href="https://github.com/unifyWeb3/precall-solana" className="underline">
            Source code
          </a>
        </p>
      </section>

      <section aria-labelledby="road-h">
        <div className="flex items-center gap-3">
          <h2 id="road-h" className="text-2xl font-semibold tracking-tight">
            Roadmap
          </h2>
          <span className="rounded-full border border-stake/50 bg-stake-soft px-2 py-0.5 text-xs font-medium text-stake-text">Planned, not built</span>
        </div>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {ROADMAP.map((r) => (
            <li key={r} className="rounded-[var(--radius-control)] border border-dashed border-line bg-surface p-3 text-sm">
              {r}
            </li>
          ))}
        </ul>
      </section>

    </div>
  );
}
