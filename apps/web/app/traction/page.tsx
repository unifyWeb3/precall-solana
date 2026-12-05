import { listCalls } from "@/lib/server/chain";
import { fmtUsdc } from "@/lib/score";

export const revalidate = 60;

export default async function Traction() {
  const calls = await listCalls();
  const settled = calls.filter((c) => c.result !== "none");
  const unlocks = calls.reduce((a, c) => a + c.unlockCount, 0);
  const bonded = calls.reduce((a, c) => a + c.bond, 0);
  const rows: [string, string][] = [
    ["Calls published", String(calls.length)],
    ["Calls settled", String(settled.length)],
    ["Unlocks (all wallets, incl. the house demo wallet)", String(unlocks)],
    ["USDC bonded behind calls", fmtUsdc(bonded)],
  ];
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">Traction</h1>
      <p className="text-sm text-muted">Counted from chain on every page load (devnet). Market totals only; nothing about any pick before its reveal.</p>
      <dl className="num grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 rounded-lg border border-line bg-card p-4 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
