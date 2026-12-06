import { traction } from "@/lib/server/traction";
import { explorerAccount } from "@/lib/config";
import type { Bucket } from "@/lib/traction-core";

export const revalidate = 300;

const usd = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function Wallets({ ws }: { ws: Bucket["active"] }) {
  if (!ws.length) return <span className="text-muted">none</span>;
  return (
    <span className="num">
      {ws.map((w, i) => (
        <span key={w.wallet}>
          {i > 0 && ", "}
          <a className="underline" href={explorerAccount(w.wallet)} target="_blank" rel="noreferrer">
            {short(w.wallet)}
          </a>
        </span>
      ))}
    </span>
  );
}

function Line({ title, note, b, headline }: { title: string; note: string; b: Bucket; headline?: boolean }) {
  return (
    <section className={`rounded-lg border bg-card p-4 ${headline ? "border-pitch" : "border-line"}`}>
      <h2 className="font-semibold">{title}</h2>
      <p className="text-xs text-muted">{note}</p>
      <p className="num mt-2 text-2xl font-semibold">
        {b.active.length} <span className="text-sm font-normal text-muted">wallet{b.active.length === 1 ? "" : "s"} that unlocked or traded</span>
      </p>
      <dl className="num mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">Unlocks</dt>
          <dd>{b.unlocks}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Trades</dt>
          <dd>{b.trades}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Volume (test USDC)</dt>
          <dd>{usd(b.volumeUsdc)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">pm-AMM fees (test USDC)</dt>
          <dd>{usd(b.feesUsdc)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs">
        Wallets: <Wallets ws={b.active} />
      </p>
      <p className="mt-1 text-xs">
        Faucet only (took test funds, no unlock or trade): {b.faucetOnly.length} <Wallets ws={b.faucetOnly} />
      </p>
    </section>
  );
}

export default async function Traction() {
  const t = await traction();
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Traction</h1>
      <p className="text-sm text-muted">
        Read from Solana devnet at {new Date(t.pulledAt * 1000).toUTCString().slice(5, 22)} UTC (refreshed every 5 minutes). Real matches only in the first two lines: {t.calls.real} call{t.calls.real === 1 ? "" : "s"} published, {t.calls.settled} settled. A wallet counts as outside only when we have confirmed nobody on the team controls it; anything unconfirmed is shown but not counted. Every wallet links to its on-chain history.
      </p>
      <Line headline title="Confirmed outside wallets" note="Counted. Real matches." b={t.real.outside} />
      <Line title="Unconfirmed wallets (not counted)" note="Not ours as far as we know, but not confirmed outside yet. Real matches." b={t.real.unknown} />
      <Line title="Our own test activity" note="Our wallets: analysts, treasury, demo and test wallets, on real and practice markets. Never counted." b={t.own} />
    </div>
  );
}
