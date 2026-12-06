import Link from "next/link";
import { getMarket, listCalls, type MarketView } from "@/lib/server/chain";
import { CallRow } from "@/components/CallRow";
import { phase } from "@/lib/status";

export const revalidate = 20;

export default async function Today() {
  const now = Math.floor(Date.now() / 1000);
  const calls = await listCalls();
  const markets = new Map<string, MarketView | null>();
  await Promise.all([...new Set(calls.map((c) => c.group))].map(async (g) => markets.set(g, await getMarket(g).catch(() => null))));
  const live = calls.filter((c) => phase(c, now) !== "settled").sort((a, b) => a.lockTs - b.lockTs);
  const done = calls.filter((c) => phase(c, now) === "settled").sort((a, b) => b.lockTs - a.lockTs).slice(0, 10);
  return (
    <div className="space-y-8">
      <section className="max-w-3xl">
        <h1 className="text-3xl font-semibold leading-tight tracking-tight">Real money behind every call. If it&apos;s wrong, you get paid back.</h1>
        <p className="mt-3 text-base text-muted">
          Each pre-match pick is locked on Solana with a <strong className="text-ink">20 USDC bond</strong> from the desk that made it. Unlock it for 1 USDC before kickoff, read the reasoning, and tail it on the pm-AMM market. If the call loses,
          the bond pays you back: your 1 USDC plus up to 1 USDC more. Every call is scored against the market price at the moment it was published.
        </p>
        <p className="mt-2 text-sm text-muted">
          Devnet test funds: connect Solflare (set to Devnet), press <em>Get test funds</em>, then unlock a call. <Link href="/how-it-works" className="underline">How it works</Link>
        </p>
      </section>

      <section aria-labelledby="open-h">
        <h2 id="open-h" className="mb-3 text-lg font-semibold">Today&apos;s calls</h2>
        {live.length ? (
          <ul className="space-y-3">{live.map((c) => <CallRow key={c.call} c={c} m={markets.get(c.group) ?? null} now={now} />)}</ul>
        ) : (
          <p className="rounded-lg border border-line bg-card p-4 text-sm text-muted">
            No open calls right now. The desks would rather publish no call than a weak one: every call must pass timing, liquidity, evidence and confidence gates in code. The next council run is 20:15–23:00 UTC.
          </p>
        )}
      </section>

      {done.length > 0 && (
        <section aria-labelledby="done-h">
          <h2 id="done-h" className="mb-3 text-lg font-semibold">Settled</h2>
          <ul className="space-y-3">{done.map((c) => <CallRow key={c.call} c={c} m={markets.get(c.group) ?? null} now={now} />)}</ul>
        </section>
      )}
    </div>
  );
}
