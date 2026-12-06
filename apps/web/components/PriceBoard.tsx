import { OUTCOMES } from "@/lib/config";
import { cents } from "@/lib/copy";
import { Icon } from "./Icon";

export type BoardState =
  | { kind: "live"; prices: [number, number, number] }
  | { kind: "closed"; last: [number, number, number] | null; lastAt: number | null }
  | { kind: "final"; winningLeg: number } // 255 = match not played
  | { kind: "unknown" };

/**
 * Three outcome tiles. The price in cents is what one share costs (it pays 1 USDC if that outcome
 * happens), so it also reads as the market's chance. Never shows NaN: closed markets show the last
 * price before trading closed, greyed, or a dash when none was recorded.
 */
export function PriceBoard({ state, line, pick, teams }: { state: BoardState; line: [number, number, number] | null; pick: number | null; teams?: [string, string] }) {
  const names = teams ? [teams[0], "Draw", teams[1]] : OUTCOMES;
  const caption =
    state.kind === "live" ? "Market price now" : state.kind === "closed" ? "Trading closed" : state.kind === "final" ? (state.winningLeg === 255 ? "Match not played: all trades refunded" : "Final result") : "Market price unavailable";
  return (
    <section aria-labelledby="board-h">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="board-h" className="text-sm font-medium text-muted">
          {caption}
          {state.kind === "closed" && <span className="font-normal">{state.last ? " · last price before close" : " · liquidity withdrawn after kickoff"}</span>}
        </h2>
      </div>
      <ul className="grid grid-cols-3 gap-2">
        {OUTCOMES.map((o, i) => {
          const p = state.kind === "live" ? state.prices[i]! : state.kind === "closed" ? (state.last?.[i] ?? null) : state.kind === "final" && state.winningLeg !== 255 ? (state.winningLeg === i ? 1 : 0) : null;
          const won = state.kind === "final" && state.winningLeg === i;
          const isPick = pick === i;
          return (
            <li key={o} className={`relative rounded-[var(--radius-card)] border bg-surface px-3 pb-3 pt-2.5 ${isPick ? "border-ink ring-1 ring-ink" : "border-line"} ${state.kind === "closed" ? "text-muted" : ""}`}>
              <div className="flex items-center justify-between gap-1 text-xs text-muted">
                <span className="truncate" title={names[i]}>{names[i]}</span>
                {won && <Icon name="check" className="h-4 w-4 text-pitch" />}
              </div>
              <div className={`figure mt-1 text-2xl font-semibold sm:text-3xl ${state.kind === "closed" ? "text-muted" : "text-ink"}`}>{p === null ? "–" : cents(p)}</div>
              <div className="num text-xs text-muted">{line ? `${Math.round(line[i]! * 100)}¢ when published` : " "}</div>
              {isPick && <span className="absolute -top-2.5 right-2 rounded-full bg-ink px-2 py-0.5 text-[11px] font-medium text-white">Pick</span>}
              {won && <span className="sr-only"> (won)</span>}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted">A share costs its price in cents and pays 1 USDC if that outcome happens.</p>
    </section>
  );
}
