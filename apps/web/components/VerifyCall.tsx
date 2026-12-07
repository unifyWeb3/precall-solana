"use client";
// "Verify this call": asks /api/verify to rebuild the commit-reveal check from chain history and shows
// both transactions, so anyone can check that the revealed pick is the one committed before kickoff.
import { useState } from "react";

type V = {
  publish: { signature: string; commitment: string } | null;
  reveal: { signature: string; outcome: number; salt: string; reasoningSha256: string } | null;
  recomputed: string | null;
  status: "match" | "mismatch" | "not-revealed" | "no-publish" | "history-too-long" | "rpc-limit";
  error?: string;
};
const tx = (s: string) => `https://solscan.io/tx/${s}?cluster=devnet`;
const OUT = ["Home", "Draw", "Away"];

export function VerifyCall({ call }: { call: string }) {
  const [v, setV] = useState<V | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/verify?call=${call}`);
      setV((await r.json()) as V);
    } catch (e) {
      setV({ publish: null, reveal: null, recomputed: null, status: "no-publish", error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button type="button" onClick={run} disabled={busy} className="rounded-[var(--radius-control)] border border-line px-3 py-1.5 text-sm font-medium hover:bg-bg disabled:opacity-60">
        {busy ? "Reading chain history…" : "Verify this call"}
      </button>
      <div aria-live="polite" className="mt-2 text-sm">
        {v?.error && <p className="text-loss">Couldn&apos;t verify: {v.error}</p>}
        {v && !v.error && (
          <div className="space-y-1">
            <p className="font-medium">
              {v.status === "match" && "Match: the revealed pick is the one committed on chain before kickoff."}
              {v.status === "mismatch" && "Mismatch: the reveal does not hash to the committed fingerprint."}
              {v.status === "not-revealed" && "Not revealed yet: only the fingerprint is public."}
              {v.status === "no-publish" && "No publish transaction found for this address."}
              {v.status === "history-too-long" && "This call has too much history to check here. Run the command below; it reads the full history."}
              {v.status === "rpc-limit" && "The check hit its per-request limit. Try again in a minute, or run the command below."}
            </p>
            {v.publish && (
              <p className="text-muted">
                Committed: <code className="num break-all">{v.publish.commitment}</code> (
                <a className="underline" href={tx(v.publish.signature)} target="_blank" rel="noreferrer">
                  publish tx
                </a>
                )
              </p>
            )}
            {v.reveal && (
              <p className="text-muted">
                Revealed {OUT[v.reveal.outcome] ?? v.reveal.outcome}, recomputed sha256(call ‖ outcome ‖ salt ‖ reasoning hash):{" "}
                <code className="num break-all">{v.recomputed}</code> (
                <a className="underline" href={tx(v.reveal.signature)} target="_blank" rel="noreferrer">
                  reveal tx
                </a>
                )
              </p>
            )}
            <p className="text-xs text-muted">
              Same check offline: <code>npx tsx scripts/verify-call.ts {call}</code>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
