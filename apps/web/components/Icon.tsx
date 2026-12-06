// Small line icons (24-grid, 1.75 stroke). Decorative: always paired with text.
const P = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6L6 18",
  clock: "M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  lock: "M7 11V8a5 5 0 0110 0v3M6 11h12v9H6z",
  unlock: "M7 11V8a5 5 0 019.6-2M6 11h12v9H6z",
  info: "M12 11v6M12 7.5v.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  arrow: "M5 12h14M13 6l6 6-6 6",
  external: "M14 5h5v5M19 5l-8 8M18 14v5H5V6h5",
  dot: "M12 12m-3 0a3 3 0 106 0 3 3 0 10-6 0",
  wallet: "M4 7h14a2 2 0 012 2v9a2 2 0 01-2 2H4zM4 7l11-3v3M16 13.5h.01",
  coins: "M8 8a5 3 0 1010 0A5 3 0 108 8zM6 12c0 1.7 2.7 3 6 3M6 16c0 1.7 2.7 3 6 3",
  pause: "M9 6v12M15 6v12",
} as const;
export type IconName = keyof typeof P;
export function Icon({ name, className = "h-4 w-4" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d={P[name]} />
    </svg>
  );
}
