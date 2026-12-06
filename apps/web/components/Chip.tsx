import { Icon, type IconName } from "./Icon";

const TONE = {
  open: "border-pitch/40 text-pitch bg-pitch-soft",
  neutral: "border-line text-ink bg-surface",
  win: "border-pitch/40 text-pitch bg-pitch-soft",
  loss: "border-loss/40 text-loss bg-loss-soft",
  stake: "border-stake/50 text-stake-text bg-stake-soft",
  practice: "border-stake/50 text-stake-text bg-stake-soft",
} as const;
const ICON: Record<keyof typeof TONE, IconName> = { open: "clock", neutral: "pause", win: "check", loss: "x", stake: "coins", practice: "info" };

/** Status in words with an icon; colour is never the only cue. */
export function Chip({ tone, label, icon }: { tone: keyof typeof TONE; label: string; icon?: IconName }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>
      <Icon name={icon ?? ICON[tone]} className="h-3.5 w-3.5" />
      {label}
    </span>
  );
}
