"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction } from "@solana/web3.js";
import type { CallView } from "@/lib/server/chain";
import { explorerTx, unlockPda } from "@/lib/config";
import { statusText } from "@/lib/status";
import { claimUnlockerIxs } from "@/lib/tx";
import { Chip } from "@/components/Chip";
import { WalletButton } from "@/components/WalletButton";

/** Calls this wallet unlocked (an Unlock account still exists), with the claim right here. */
export default function MyCalls() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const [rows, setRows] = useState<CallView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!publicKey) return;
    try {
      const { calls } = (await (await fetch("/api/calls", { cache: "no-store" })).json()) as { calls: CallView[] };
      const open = calls.filter((c) => !c.closed);
      const infos = await connection.getMultipleAccountsInfo(open.map((c) => unlockPda(new PublicKey(c.call), publicKey)));
      setRows(open.filter((_, i) => infos[i]));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [publicKey, connection]);
  useEffect(() => {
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
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const now = Math.floor(Date.now() / 1000);
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">My calls</h1>
      <p className="text-sm text-muted">Calls this wallet unlocked. After a Loss, No reveal or Void you can claim here; if you don&apos;t, it is sent to your wallet automatically about 24 hours after settlement.</p>
      {!publicKey && (
        <div className="space-y-2">
          <p className="text-sm text-muted">Connect your wallet to see your calls.</p>
          <WalletButton />
        </div>
      )}
      {err && (
        <p role="alert" className="text-sm text-loss">
          {err}
        </p>
      )}
      {publicKey && rows === null && !err && <p className="text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && Object.keys(done).length === 0 && (
        <p className="text-sm text-muted">
          No open unlocks for this wallet. Claimed and closed calls drop off this list. <Link href="/" className="underline">See today&apos;s calls</Link>.
        </p>
      )}
      {rows && rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((c) => {
            const s = statusText(c, now);
            const pays = c.result === "loss" || c.result === "noReveal" || c.result === "void";
            const sig = done[c.call];
            return (
              <li key={c.call} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-card p-3 text-sm">
                <Link href={`/call/${c.call}`} className="font-medium underline">
                  {c.label}
                </Link>
                <Chip tone={s.tone} label={s.label} />
                <span className="text-muted">{c.deskName}</span>
                <span className="ml-auto">
                  {sig ? (
                    <a className="text-win underline" href={explorerTx(sig)} target="_blank" rel="noreferrer">
                      ✓ Claimed (tx)
                    </a>
                  ) : c.result === "none" ? (
                    <span className="text-muted">{s.detail}</span>
                  ) : (
                    <button disabled={busy === c.call} onClick={() => void claim(c)} className="rounded-md bg-pitch px-3 py-1.5 font-medium text-white disabled:opacity-50">
                      {busy === c.call ? "Claiming…" : pays ? `Claim ${c.result === "void" ? "refund" : "payout"}` : "Close unlock (call won)"}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
