import { traction } from "@/lib/server/traction";

export const revalidate = 300;

export default async function Traction() {
  const t = await traction();
  const rows: [string, string, string][] = [
    ["External wallets that traded on our pm-AMM markets", String(t.trades.externalWallets), `${t.trades.external} trades, ${t.trades.externalVolumeUsdc.toLocaleString("en-US", { maximumFractionDigits: 2 })} test USDC in`],
    ["External wallets that unlocked a call", String(t.unlocks.externalWallets), `${t.unlocks.external} unlocks on open calls`],
    ["Wallets funded by Get test funds", String(t.faucetWallets), "excludes our own test wallets"],
    ["Calls published / settled", `${t.calls} / ${t.settled}`, "live desks only; rehearsals are never counted"],
    ["House activity (not counted as users)", `${t.unlocks.house} unlocks, ${t.trades.house} trades`, "demo wallet unlocks every call so the refund path is always exercised"],
  ];
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Traction</h1>
      <p className="text-sm text-muted">
        Counted from Solana devnet, refreshed every 5 minutes (last {new Date(t.at * 1000).toUTCString().slice(17, 22)} UTC). Our own wallets (desks, treasury, demo and test wallets) are listed in the code and excluded from user counts.
      </p>
      <table className="num w-full rounded-lg border border-line bg-card text-left text-sm">
        <caption className="sr-only">Traction</caption>
        <tbody>
          {rows.map(([k, v, note]) => (
            <tr key={k} className="border-t border-line first:border-t-0">
              <th scope="row" className="p-3 font-normal text-muted">
                {k}
                <div className="text-xs">{note}</div>
              </th>
              <td className="p-3 text-right text-base font-semibold">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {t.trades.capped && <p className="text-xs text-muted">Trade counts read the latest 200 transactions per market leg; busier legs are undercounted.</p>}
    </div>
  );
}
