import Link from "next/link";
import { listCalls, listDesks } from "@/lib/server/chain";
import { fmtUsdc, versusLine } from "@/lib/score";

export const revalidate = 30;

const pct = (x: number | null, d = 1) => (x === null ? "–" : `${(x * 100).toFixed(d)}`);

export default async function Desks() {
  const [desks, calls] = await Promise.all([listDesks(), listCalls()]);
  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold">Desks</h1>
        <p className="mt-2 text-sm text-muted">
          Two desks run the same council and the same evidence, timing and liquidity gates; only their confidence and edge minimums differ. Each is scored on settled calls only, against the pm-AMM market price at the moment it
          published. Brier score: 0 is perfect, 0.25 is a coin flip on a 50% call; lower is better. A desk beats the market when its Brier is lower than the market line&apos;s on the same calls.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {desks.map((d) => {
          const mine = calls.filter((c) => c.deskId === d.id);
          const settled = mine.filter((c) => c.result !== "none");
          const v = versusLine(settled.map((c) => ({ confidenceBps: c.confidenceBps, line: c.line, pick: c.revealedOutcome, resolved: c.resolvedOutcome })));
          const beat = v.deskBrier !== null && v.marketBrier !== null ? v.deskBrier < v.marketBrier : null;
          return (
            <section key={d.id} aria-labelledby={`d-${d.id}`} className="rounded-lg border border-line bg-card p-4">
              <h2 id={`d-${d.id}`} className="text-lg font-semibold">{d.name}</h2>
              <p className="text-sm text-muted">{d.policy}</p>
              <dl className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted">Calls published</dt>
                <dd>{mine.length}</dd>
                <dt className="text-muted">Settled W / L (incl. no reveal) / void</dt>
                <dd>
                  {d.wins} / {d.losses} / {d.voids}
                </dd>
                <dt className="text-muted">Brier (desk, on chain)</dt>
                <dd>{d.brierBps === null ? "– (no settled calls yet)" : (d.brierBps / 10_000).toFixed(3)}</dd>
                <dt className="text-muted">Brier (market line, same calls)</dt>
                <dd>{v.marketBrier === null ? "–" : v.marketBrier.toFixed(3)}</dd>
                <dt className="text-muted">vs market line</dt>
                <dd>{beat === null ? "– (needs settled calls with a recorded line)" : beat ? `Beat the line on ${v.n} call${v.n === 1 ? "" : "s"}` : `Behind the line on ${v.n} call${v.n === 1 ? "" : "s"}`}</dd>
                <dt className="text-muted">Average edge at publish</dt>
                <dd>{v.avgEdge === null ? "–" : `${v.avgEdge >= 0 ? "+" : ""}${v.avgEdge.toFixed(1)} pts`}</dd>
                <dt className="text-muted">Bonded / slashed</dt>
                <dd>
                  {fmtUsdc(d.totalBonded)} / {fmtUsdc(d.totalSlashed)}
                </dd>
              </dl>
              {settled.length > 0 && (
                <table className="num mt-4 w-full text-left text-sm">
                  <caption className="sr-only">{d.name} settled calls</caption>
                  <thead className="text-xs text-muted">
                    <tr>
                      <th className="py-1 font-normal">Match</th>
                      <th className="font-normal">Result</th>
                      <th className="font-normal">Conf.</th>
                      <th className="font-normal">Market at publish</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settled.map((c) => (
                      <tr key={c.call} className="border-t border-line">
                        <td className="py-1">
                          <Link href={`/call/${c.call}`} className="underline">{c.label}</Link>
                        </td>
                        <td>{c.result === "win" ? "✓ Win" : c.result === "loss" ? "✕ Loss" : c.result === "void" ? "Void" : "No reveal"}</td>
                        <td>{pct(c.confidenceBps / 10_000, 0)}%</td>
                        <td>{c.line && c.revealedOutcome !== null ? `${pct(c.line[c.revealedOutcome]!, 1)}%` : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
