// Call page while the pick and its market are read from chain: header, price board, action panel.
export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading pick">
      <div className="skeleton h-4 w-40" />
      <div className="skeleton h-9 w-72 max-w-full" />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <div className="grid grid-cols-3 gap-2">
            <div className="skeleton h-20" />
            <div className="skeleton h-20" />
            <div className="skeleton h-20" />
          </div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <div className="skeleton h-5 w-32" />
          <div className="skeleton mt-4 h-11 w-full" />
          <div className="skeleton mt-3 h-3 w-48" />
        </div>
      </div>
      <p className="sr-only" role="status">
        Reading the pick from Solana devnet…
      </p>
    </div>
  );
}
