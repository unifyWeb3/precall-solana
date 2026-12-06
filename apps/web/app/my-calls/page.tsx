"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction } from "@solana/web3.js";
import type { CallView } from "@/lib/server/chain";
import { explorerTx, unlockPda } from "@/lib/config";
import { statusText } from "@/lib/status";
import { claimUnlockerIxs } from "@/lib/tx";
import { payoutIfWrong, usd } from "@/lib/copy";
import { decodeError } from "@/lib/errors";
import { isPractice } from "@/lib/labels";
import { Chip } from "@/components/Chip";
import { Icon } from "@/components/Icon";
import { WalletButton } from "@/components/WalletButton";
import { useToast } from "@/components/Toast";
import { WalletReady } from "@/components/Providers";

/** What this wallet is owed on a settled pick (raw USDC), and the button label. */
function owed(c: CallView): { amount: number; label: string; note: string } {
  if (c.result === "loss" || c.result === "noReveal") return { amount: payoutIfWrong(c.bond, c.unlockPrice, c.unlockCount).total, label: "Claim payout", note: "Pick wrong: your unlock back plus a share of the stake." };
  if (c.result === "void") return { amount: c.unlockPrice, label: "Claim refund", note: "Match not played: full refund." };
  return { amount: 0, label: "Close unlock", note: "Pick right: nothing is owed. Closing returns the small account deposit." };
}

export default function MyCalls() {
  return (
    <WalletReady fallback={<div className="max-w-3xl space-y-4"><h1 className="text-3xl font-semibold tracking-tight">My calls</h1><div className="skeleton h-24 w-full" /></div>}>
      <MyCallsInner />
    </WalletReady>
  );
}

/** Picks this wallet unlocked that still have an unlock account (claimed picks drop off), with the claim right here. */
function MyCallsInner() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const toast = useToast();
  const [rows, setRows] = useState<CallView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [updated, setUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    if (!publicKey) return;
    setErr(null);
    try {
      const r = await fetch("/api/calls?all=1", { cache: "no-store" });
      if (!r.ok) throw new Error(`Couldn't load picks (HTTP ${r.status}). Try again in a moment.`);
      const { calls } = (await r.json()) as { calls: CallView[] };
      const open = calls.filter((c) => !c.closed);
      const infos = await connection.getMultipleAccountsInfo(open.map((c) => unlockPda(new PublicKey(c.call), publicKey)));
      setRows(open.filter((_, i) => infos[i]).sort((a, b) => b.lockTs - a.lockTs));
      setUpdated(new Date());
    } catch (e) {
      setErr(decodeError(e));
    }
  }, [publicKey, connection]);
  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  const claim = async (c: CallView) => {
    if (!publicKey) return;
    setBusy(c.call);
    setErr(null);
    try {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...(await claimUnlockerIxs(connection, publicKey, new PublicKey(c.call))));
      const sig = await sendTransaction(tx, connection);
      const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new Error(`claim failed on chain: ${JSON.stringify(res.value.err)}`);
      setDone((d) => ({ ...d, [c.call]: sig }));
      const o = owed(c);
      toast({ tone: "ok", text: o.amount ? `${usd(o.amount)} USDC claimed for ${c.label}.` : `Unlock closed for ${c.label}.`, sig });
    } catch (e) {
      setErr(decodeError(e));
    } finally {
      setBusy(null);
    }
  };

  const now = Math.floor(Date.now() / 1000);
  const claimable = rows?.filter((c) => c.result !== "none" && !done[c.call]) ?? [];
  const total = claimable.reduce((a, c) => a + owed(c).amount, 0);
  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">My calls</h1>
        <p className="mt-2 text-muted">Picks you unlocked. When a pick is wrong you can claim here; if you don&apos;t, it is sent to your wallet automatically about 24 hours after settlement.</p>
      </header>

      {!publicKey && (
        <div className="rounded-[var(--radius-card)] border border-dashed border-line bg-surface p-5">
          <p className="font-medium">Connect your wallet to see your picks.</p>
          <p className="mt-1 text-sm text-muted">Use the same wallet you unlocked with, on Devnet.</p>
          <div className="mt-3">
            <WalletButton />
          </div>
        </div>
      )}

      {err && (
        <p role="alert" className="flex gap-2 rounded-[var(--radius-control)] border border-loss/40 bg-loss-soft p-3 text-sm text-loss">
          <Icon name="x" className="mt-0.5 h-4 w-4" />
          <span>
            {err}{" "}
            <button onClick={() => void load()} className="underline">
              Retry
            </button>
          </span>
        </p>
      )}

      {publicKey && rows === null && !err && (
        <ul className="space-y-3" aria-label="Loading your picks">
          {[0, 1].map((i) => (
            <li key={i} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
              <div className="skeleton h-4 w-40" />
              <div className="skeleton mt-3 h-3 w-64" />
            </li>
          ))}
        </ul>
      )}

      {claimable.length > 0 && total > 0 && (
        <p className="flex items-center gap-2 rounded-[var(--radius-card)] border border-pitch/40 bg-pitch-soft p-4">
          <Icon name="check" className="h-5 w-5 text-pitch" />
          <span>
            <strong className="figure">{usd(total)} USDC</strong> ready to claim.
          </span>
        </p>
      )}

      {rows?.length === 0 && Object.keys(done).length === 0 && (
        <div className="rounded-[var(--radius-card)] border border-dashed border-line bg-surface p-5">
          <p className="font-medium">No unlocked picks in this wallet.</p>
          <p className="mt-1 text-sm text-muted">Claimed picks drop off this list. Unlock a pick to see it here.</p>
          <Link href="/" className="mt-3 inline-flex min-h-10 items-center gap-1 text-sm font-medium underline">
            See the picks <Icon name="arrow" />
          </Link>
        </div>
      )}

      {rows && rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((c) => {
            const s = statusText(c, now);
            const sig = done[c.call];
            const o = owed(c);
            return (
              <li key={c.call} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={s.tone} label={s.label} />
                  {isPractice(c.label) && <Chip tone="practice" label="Practice" />}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                  <span>
                    <Link href={`/call/${c.call}`} className="font-semibold underline">
                      {c.label}
                    </Link>
                    <span className="block text-sm text-muted">{c.result !== "none" ? o.note : isPractice(c.label) ? "Practice pick. Claiming the practice result needs our worker; it runs on a laptop, so it can take a few minutes." : s.detail}</span>
                  </span>
                  {sig ? (
                    <a className="inline-flex items-center gap-1 text-sm text-pitch underline" href={explorerTx(sig)} target="_blank" rel="noreferrer">
                      <Icon name="check" /> Claimed: view on Solscan
                    </a>
                  ) : c.result !== "none" ? (
                    <button disabled={busy === c.call} onClick={() => void claim(c)} className="inline-flex min-h-11 items-center rounded-[var(--radius-control)] bg-ink px-4 text-sm font-medium text-white disabled:opacity-50">
                      {busy === c.call ? "Confirm in your wallet…" : o.amount ? `${o.label} · ${usd(o.amount)} USDC` : o.label}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {updated && <p className="num text-xs text-muted">Updated {updated.toLocaleTimeString()}</p>}
    </div>
  );
}
