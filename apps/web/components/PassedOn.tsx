import { PASS_TEXT, type Passed } from "@/lib/server/passed";
import { LocalTime } from "./Countdown";

const NAME = { sharp: "Sharp", volume: "Volume" } as const;

/** Matches the analysts looked at and passed on (kicked off only). `desk` limits to one analyst. */
export function PassedOn({ items, desk, limit = 6 }: { items: Passed[]; desk?: "sharp" | "volume"; limit?: number }) {
  const rows = items.filter((p) => !desk || p.desks[desk]).slice(0, limit);
  if (!rows.length) return <p className="text-sm text-muted">Nothing passed on yet.</p>;
  return (
    <ul className="divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
      {rows.map((p) => (
        <li key={p.eventId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3 text-sm">
          <span>
            <span className="font-medium">
              {p.home} v {p.away}
            </span>
            <span className="block text-xs text-muted">
              <LocalTime ts={Math.floor(Date.parse(p.kickoff) / 1000)} />
            </span>
          </span>
          <span className="text-muted">
            {(desk ? [desk] : (["sharp", "volume"] as const))
              .filter((d) => p.desks[d])
              .map((d) => `${NAME[d]} passed: ${PASS_TEXT[p.desks[d]!]}`)
              .join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  );
}
