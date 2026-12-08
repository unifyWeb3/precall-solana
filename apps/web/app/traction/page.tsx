import { traction } from "@/lib/server/traction";
import { explorerAccount } from "@/lib/config";
import type { Bucket } from "@/lib/traction-core";

export const revalidate = 300;
export const metadata = { title: "Traction: Precall" };

const money = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function Wallets({ ws }: { ws: Bucket["active"] }) {
  if (!ws.length) return <span className="text-muted">none</span>;
  return (
    <span className="num">
      {ws.map((w, i) => (
        <span key={w.wallet}>
          {i > 0 && ", "}
          <a className="underline" href={explorerAccount(w.wallet)} target="_blank" rel="noreferrer" title={w.wallet}>
            {short(w.wallet)}
          </a>
        </span>
      ))}
    </span>
  );
}

function Line({ title, note, b, headline, faucet = true }: { title: string; note: string; b: Bucket; headline?: boolean; faucet?: boolean }) {
  return (
    <section className={`rounded-[var(--radius-card)] border bg-surface p-5 ${headline ? "border-pitch border-2" : "border-line"}`}>
      <h2 className={headline ? "text-lg font-semibold" : "font-semibold"}>{title}</h2>
      <p className="text-sm text-muted">{note}</p>
      <p className="mt-3">
        <span className={`figure font-semibold ${headline ? "text-4xl" : "text-2xl"}`}>{b.active.length}</span> <span className="text-sm text-muted">wallet{b.active.length === 1 ? "" : "s"} that unlocked or traded</span>
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[
          ["Unlocks", String(b.unlocks)],
          ["Trades", String(b.trades)],
          ["Volume", `${money(b.volumeUsdc)}`],
          ["Market fees", `${money(b.feesUsdc)}`],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted">{k}</dt>
            <dd className="figure">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-xs text-muted">Volume and fees in test USDC.</p>
      <p className="mt-3 text-xs">
        Wallets: <Wallets ws={b.active} />
      </p>
      {faucet && (
        <p className="mt-1 text-xs">
          Took test funds only (no unlock or trade, not counted above): <span className="figure">{b.faucetOnly.length}</span> <Wallets ws={b.faucetOnly} />
        </p>
      )}
    </section>
  );
}

export default async function Traction() {
  let t: Awaited<ReturnType<typeof traction>>;
  try {
    // At build time, give up after 40 s (Next fails a page after 60 s) and use the fallback below.
    t = process.env.NEXT_PHASE === "phase-production-build"
      ? await Promise.race([traction(), new Promise<never>((_, no) => setTimeout(() => no(new Error("build-time read took over 40 s")), 40_000).unref())])
      : await traction();
  } catch (e) {
    // At build time a throttled RPC must not fail the deploy: ship this state and let the 5-minute
    // refresh fill the page. At runtime rethrow, so the last good page keeps being served.
    if (process.env.NEXT_PHASE !== "phase-production-build") throw e;
    return (
      <div className="max-w-3xl space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">Traction</h1>
        <p className="text-muted">Couldn&apos;t read Solana devnet just now. This page refreshes every 5 minutes; the same numbers come from <code>pnpm traction:report</code>.</p>
      </div>
    );
  }
  const pulled = new Date(t.pulledAt * 1000).toISOString().replace("T", " ").slice(0, 16);
  return (
    <div className="max-w-3xl space-y-5">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Traction</h1>
        <p className="mt-2 text-muted">
          Read from Solana devnet at <span className="num">{pulled}</span> UTC, refreshed every 5 minutes. A wallet counts only when we have confirmed that nobody on the team controls it; anything unconfirmed is shown but not counted. Every
          number links to the wallets behind it.
        </p>
      </header>

      <section aria-label="Wallets that unlocked or traded, any market" className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-[var(--radius-card)] border-2 border-pitch bg-surface p-4">
          <h2 className="font-semibold">Confirmed outside</h2>
          <p className="mt-2">
            <span className="figure text-4xl font-semibold">{t.any.outside.active.length}</span>
          </p>
          <p className="text-sm">
            <span className="figure">{t.real.outside.active.length}</span> on real matches, <span className="figure">{t.practice.outside.active.length}</span> on practice rounds
          </p>
          <p className="mt-2 text-xs text-muted">Counted. A wallet moves here only when the team confirms in writing that nobody on it controls it.</p>
          <p className="mt-2 text-xs">
            <Wallets ws={t.any.outside.active} />
          </p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
          <h2 className="font-semibold">Outside, not linked to us</h2>
          <p className="mt-2">
            <span className="figure text-4xl font-semibold">{t.notLinked.length}</span>
          </p>
          <p className="text-sm text-muted">not counted until confirmed</p>
          <p className="mt-2 text-xs text-muted">Not in our wallet list, never funded by our keys, no shared faucet pattern.</p>
          <p className="mt-2 text-xs">
            <Wallets ws={t.notLinked} />
          </p>
          {t.linked.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              Also unconfirmed but linked, so excluded:{" "}
              {t.linked.map((l, i) => (
                <span key={l.wallet}>
                  {i > 0 && "; "}
                  <a className="num underline" href={explorerAccount(l.wallet)} target="_blank" rel="noreferrer">
                    {short(l.wallet)}
                  </a>{" "}
                  ({l.why})
                </span>
              ))}
            </p>
          )}
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
          <h2 className="font-semibold">Ours</h2>
          <p className="mt-2">
            <span className="figure text-4xl font-semibold">{t.own.active.length}</span>
          </p>
          <p className="text-sm text-muted">never counted</p>
          <p className="mt-2 text-xs text-muted">Analysts, treasury, demo and test wallets, including the wallets we use to test every deploy.</p>
        </div>
      </section>
      <p className="text-xs text-muted">
        Wallets that unlocked or traded on any market. Took test funds only (not counted): <span className="figure">{t.any.outside.faucetOnly.length + t.any.unknown.faucetOnly.length}</span>.
      </p>

      <section aria-labelledby="mkt-h" className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 id="mkt-h" className="font-semibold">
          pm-AMM trading by wallets that aren&apos;t ours
        </h2>
        <dl className="mt-3 grid grid-cols-3 gap-3">
          {[
            ["Volume", `${money(t.market.volumeUsdc)} USDC`],
            ["Fees", `${money(t.market.feesUsdc)} USDC`],
            ["Trades", String(t.market.trades)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="figure text-2xl font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-muted">Test USDC on devnet, confirmed and unconfirmed wallets together, real matches and practice rounds.</p>
      </section>

      <p className="text-xs text-muted">
        Method: every unlock, pm-AMM trade, claim and site-faucet payment on our markets, read from Solana devnet; our wallet list applied; unconfirmed wallets checked for funding from our keys and shared faucet networks. Reproduce it with{" "}
        <a className="underline" href="https://github.com/unifyWeb3/precall-solana/blob/main/scripts/traction-report.ts">
          <code>pnpm traction:report</code>
        </a>
        .
      </p>

      <h2 className="pt-2 text-sm font-medium text-muted">
        Real matches · {t.calls.real} pick{t.calls.real === 1 ? "" : "s"} published, {t.calls.settled} settled
      </h2>
      <Line title="Confirmed outside wallets on real matches" note="Part of the headline above." b={t.real.outside} faucet={false} />
      <Line title="Unconfirmed wallets (not counted)" note="Not ours as far as we know, but not confirmed. Real matches only." b={t.real.unknown} />

      <h2 className="pt-4 text-sm font-medium text-muted">Practice rounds · random result, not a real match</h2>
      <Line title="Confirmed outside wallets on practice rounds" note="Part of the headline above. Practice rounds and the practice pick." b={t.practice.outside} faucet={false} />
      <Line title="Unconfirmed wallets on practice rounds (not counted)" note="Not ours as far as we know, but not confirmed." b={t.practice.unknown} faucet={false} />

      <h2 className="pt-4 text-sm font-medium text-muted">Ours · never counted</h2>
      <Line title="Our own test activity" note="Our wallets (analysts, treasury, demo and test wallets) on real, practice and rehearsal markets." b={t.own} />
    </div>
  );
}
