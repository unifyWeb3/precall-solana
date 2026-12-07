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
  const t = await traction();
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

      <section className="rounded-[var(--radius-card)] border-2 border-pitch bg-surface p-5">
        <h2 className="text-lg font-semibold">Confirmed outside wallets</h2>
        <p className="text-sm text-muted">Counted. Any market: real matches and practice rounds. Each wallet counted once.</p>
        <p className="mt-3">
          <span className="figure text-4xl font-semibold">{t.any.outside.active.length}</span> <span className="text-sm text-muted">wallet{t.any.outside.active.length === 1 ? "" : "s"} that unlocked or traded</span>
        </p>
        <p className="mt-1 text-sm">
          <span className="figure">{t.real.outside.active.length}</span> on real matches, <span className="figure">{t.practice.outside.active.length}</span> on practice rounds
          <span className="text-xs text-muted"> (a wallet can be in both)</span>
        </p>
        <p className="mt-3 text-xs">
          Wallets: <Wallets ws={t.any.outside.active} />
        </p>
        <p className="mt-1 text-xs text-muted">
          Took test funds only, no unlock or trade (not counted): <span className="figure">{t.any.outside.faucetOnly.length}</span> <Wallets ws={t.any.outside.faucetOnly} />
        </p>
      </section>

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
