import { traction } from "@/lib/server/traction";
import { explorerAccount } from "@/lib/config";

export const revalidate = 300;

export default async function Traction() {
  const t = await traction();
  const usd = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows: [string, string, string][] = [
    ["Outside wallets that traded on our pm-AMM markets", String(t.trades.externalWallets), `${t.trades.external} trades`],
    ["Outside trading volume", `${usd(t.trades.externalVolumeUsdc)} USDC`, "test USDC paid in on buys and taken out on sells"],
    ["Swap fees from outside trades", `${usd(t.trades.externalFeesUsdc)} USDC`, "pm-AMM 2% fee: half to the pm-AMM DAO, half to the market creator"],
    ["Outside wallets that unlocked a call", String(t.unlocks.externalWallets), `${t.unlocks.external} unlocks, from transaction history`],
    ["Wallets funded by Get test funds", String(t.faucetWallets), "excludes our own test wallets"],
    ["Calls published / settled", `${t.calls} / ${t.settled}`, "live desks only; rehearsals are never counted"],
    ["House activity (not counted as users)", `${t.unlocks.house} unlocks, ${t.trades.house} trades, ${usd(t.trades.houseVolumeUsdc)} USDC`, "demo wallet unlocks every call so the refund path is always exercised"],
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
      {t.traders.length > 0 && (
        <table className="num w-full rounded-lg border border-line bg-card text-left text-sm">
          <caption className="p-3 text-left font-semibold">Outside traders</caption>
          <thead className="text-xs text-muted">
            <tr>
              <th className="px-3 py-1 font-normal">Wallet</th>
              <th className="px-3 font-normal">Trades</th>
              <th className="px-3 font-normal">Volume</th>
              <th className="px-3 font-normal">Fees</th>
              <th className="px-3 font-normal">Active (UTC)</th>
            </tr>
          </thead>
          <tbody>
            {t.traders.map((x) => (
              <tr key={x.wallet} className="border-t border-line">
                <td className="px-3 py-1">
                  <a className="underline" href={explorerAccount(x.wallet)} target="_blank" rel="noreferrer">
                    {x.wallet.slice(0, 8)}…
                  </a>
                </td>
                <td className="px-3">{x.trades}</td>
                <td className="px-3">{usd(x.volumeUsdc)}</td>
                <td className="px-3">{usd(x.feesUsdc)}</td>
                <td className="px-3">
                  {new Date(x.first * 1000).toISOString().slice(5, 16).replace("T", " ")}
                  {x.last !== x.first ? `–${new Date(x.last * 1000).toISOString().slice(11, 16)}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {t.trades.capped && <p className="text-xs text-muted">Trade counts read the latest 200 transactions per market leg; busier legs are undercounted.</p>}
    </div>
  );
}
