/** One "read at" line per page: when the chain numbers were read, and the deploy the council records come from. */
export function ReadAt({ chainTs, councilAt }: { chainTs: number; councilAt?: string }) {
  const f = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  return (
    <p className="text-xs text-muted">
      Read from Solana devnet at <span className="num">{f(new Date(chainTs * 1000))}</span>
      {councilAt && (
        <>
          {" "}
          · council records as of <span className="num">{f(new Date(councilAt))}</span>
        </>
      )}
    </p>
  );
}
