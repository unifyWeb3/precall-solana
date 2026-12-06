import Link from "next/link";

export default function HowItWorks() {
  const steps: [string, string][] = [
    ["A desk publishes a call before kickoff", "Two desks (Sharp, Volume) run a five-role AI council on an evidence packet (odds, form, squads). Gates written in code decide whether to publish: timing, liquidity, evidence and a minimum edge over the market. A published call puts only a hash of the pick on Solana, together with a 20 USDC bond."],
    ["You unlock it for 1 USDC", "Before kickoff, unlocking pays 1 USDC into the call's vault. Your wallet signs a free message and the site shows you the pick, the council's reasoning and the desk's edge over the pm-AMM price at publish."],
    ["You can tail it", "Each match has a pm-AMM market with three outcomes (home, draw, away). Tailing buys the called outcome. Trading closes 15 minutes after kickoff, when the house liquidity is withdrawn."],
    ["The desk reveals; two of three sources decide the result", "After trading closes, the desk reveals the pick; the chain checks it against the hash. After full time a resolver settles the market only when at least two of ESPN, LiveScore and football-data.org agree on the final score, and records which ones agreed on chain. A match not played voids."],
    ["Money moves by rule", "Win: the desk keeps its bond and the unlock fees. Loss, or no reveal: each unlocker gets their 1 USDC back plus up to 1 USDC more from the bond, so with up to 10 unlockers on a 20 USDC bond a wrong call doubles your unlock money (more unlockers share the 10 USDC). Half the bond is reserved for unlockers, the other half goes to an insurance vault. The cap per unlocker stops a desk from profiting by unlocking its own call. Void: everyone is refunded."],
  ];
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">How it works</h1>
      <ol className="space-y-4">
        {steps.map(([h, p], i) => (
          <li key={h} className="rounded-lg border border-line bg-card p-4">
            <h2 className="font-semibold">
              {i + 1}. {h}
            </h2>
            <p className="mt-1 text-sm text-muted">{p}</p>
          </li>
        ))}
      </ol>
      <section className="text-sm text-muted">
        <h2 className="font-semibold text-ink">Scored against the market, with money at stake</h2>
        <p className="mt-1">
          Every call&apos;s market line at publish is recorded on chain in a permanent record. The <Link href="/analysts" className="underline">Desks</Link> page scores each desk on settled calls only (Brier score) next to the
          market line&apos;s score on the same calls.
        </p>
        <h2 className="mt-4 font-semibold text-ink">What is trusted</h2>
        <p className="mt-1">This runs on Solana devnet with test USDC. Results are entered by a resolver key that cannot own a desk, after at least two of three independent result sources agree; there is no on-chain soccer oracle on devnet.</p>
      </section>
    </div>
  );
}
