"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import type { CallView } from "@/lib/server/chain";
import { unlockPda } from "@/lib/config";
import { statusText } from "@/lib/status";
import { Chip } from "@/components/Chip";

/** Calls this wallet unlocked (an Unlock account exists), with what to do next. */
export default function MyCalls() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [rows, setRows] = useState<CallView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!publicKey) return;
    (async () => {
      try {
        const { calls } = (await (await fetch("/api/calls", { cache: "no-store" })).json()) as { calls: CallView[] };
        const open = calls.filter((c) => !c.closed);
        const infos = await connection.getMultipleAccountsInfo(open.map((c) => unlockPda(new PublicKey(c.call), publicKey)));
        setRows(open.filter((_, i) => infos[i]));
      } catch (e) {
        setErr((e as Error).message);
      }
    })();
  }, [publicKey, connection]);
  const now = Math.floor(Date.now() / 1000);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">My calls</h1>
      {!publicKey && <p className="text-sm text-muted">Connect your wallet to see the calls you unlocked and claim payouts.</p>}
      {err && <p className="text-sm text-loss">{err}</p>}
      {publicKey && rows === null && !err && <p className="text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && (
        <p className="text-sm text-muted">
          No unlocked calls for this wallet yet. <Link href="/" className="underline">See today&apos;s calls</Link>.
        </p>
      )}
      {rows && rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((c) => {
            const s = statusText(c, now);
            const claim = c.result === "loss" || c.result === "noReveal" || c.result === "void";
            return (
              <li key={c.call} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-card p-3 text-sm">
                <Link href={`/call/${c.call}`} className="font-medium underline">{c.label}</Link>
                <Chip tone={s.tone} label={s.label} />
                <span className="text-muted">{c.deskName}</span>
                <span className="ml-auto">{claim ? <Link href={`/call/${c.call}`} className="rounded-md bg-pitch px-3 py-1.5 font-medium text-white">Claim payout</Link> : <span className="text-muted">{s.detail}</span>}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
