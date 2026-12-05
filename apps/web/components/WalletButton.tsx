"use client";
import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState } from "@solana/wallet-adapter-base";

const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

/** Wallet picker: Solflare always first, then any other detected wallet. */
export function WalletButton() {
  const { wallets, select, connect, disconnect, publicKey, connecting, wallet } = useWallet();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sorted = [...wallets].sort((a, b) => (a.adapter.name === "Solflare" ? -1 : b.adapter.name === "Solflare" ? 1 : 0));

  if (publicKey)
    return (
      <button onClick={() => void disconnect()} className="rounded-md border border-line bg-card px-3 py-1.5 text-sm num" title="Disconnect">
        {wallet?.adapter.name ?? "Wallet"} {short(publicKey.toBase58())}
      </button>
    );
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-md bg-pitch px-3 py-1.5 text-sm font-medium text-white">
        {connecting ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-2 w-64 rounded-md border border-line bg-card p-2 shadow-lg">
          {sorted.map((w) => {
            const ready = w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable;
            return (
              <button
                key={w.adapter.name}
                role="menuitem"
                onClick={async () => {
                  setErr(null);
                  if (!ready) {
                    window.open(w.adapter.url, "_blank", "noopener");
                    return;
                  }
                  select(w.adapter.name);
                  setOpen(false);
                  try {
                    await w.adapter.connect();
                  } catch {
                    try {
                      await connect();
                    } catch (e) {
                      setErr((e as Error).message);
                    }
                  }
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-paper"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.adapter.icon} alt="" width={20} height={20} />
                <span className="flex-1">{w.adapter.name}</span>
                <span className="text-xs text-muted">{ready ? "detected" : "install"}</span>
              </button>
            );
          })}
          <p className="px-2 pt-2 text-xs text-muted">Set your wallet to Devnet. Precall runs on Solana devnet with test USDC.</p>
          {err && <p className="px-2 pt-1 text-xs text-loss">{err}</p>}
        </div>
      )}
    </div>
  );
}
