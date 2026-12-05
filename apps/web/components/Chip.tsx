const TONE = {
  open: "border-pitch text-pitch bg-pitch-soft",
  neutral: "border-line text-ink bg-paper",
  win: "border-win text-win bg-pitch-soft",
  loss: "border-loss text-loss bg-[#f8e9e7]",
} as const;
const ICON = { open: "○", neutral: "◐", win: "✓", loss: "✕" } as const;

export function Chip({ tone, label }: { tone: keyof typeof TONE; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>
      <span aria-hidden>{ICON[tone]}</span>
      {label}
    </span>
  );
}
