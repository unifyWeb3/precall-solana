// Shown while a page reads Solana devnet (server render). Shapes match the pages: heading, intro, cards.
export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-9 w-56" />
      <div className="skeleton h-4 w-full max-w-xl" />
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
            <div className="skeleton h-4 w-40" />
            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="skeleton h-14" />
              <div className="skeleton h-14" />
              <div className="skeleton h-14" />
            </div>
            <div className="skeleton mt-4 h-3 w-48" />
          </div>
        ))}
      </div>
      <p className="sr-only" role="status">
        Reading from Solana devnet…
      </p>
    </div>
  );
}
