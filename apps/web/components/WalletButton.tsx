"use client";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { PracticeWalletName, PRACTICE_LABEL } from "./wallet/PracticeWallet";
import { useTestFunds } from "./TestFunds";

const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
/** Set only after the user clicked Connect and the wallet approved; read by WalletRoot's autoConnect. */
const CONNECTED_FLAG = "precall:connected-before";

/** Wallet picker: Solflare always first, then any other detected wallet. */
export function WalletButton({ autoOpen = false }: { autoOpen?: boolean }) {
  const { wallets, select, connect, disconnect, publicKey, connecting, wallet } = useWallet();
  const [open, setOpen] = useState(autoOpen);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [open]);
  useEffect(() => {
    if (publicKey) window.localStorage.setItem(CONNECTED_FLAG, "1");
  }, [publicKey]);
  // Practice wallet: fund it from the site faucet once per wallet, right after its first connect.
  const isPractice = wallet?.adapter.name === PracticeWalletName;
  const funds = useTestFunds();
  useEffect(() => {
    if (!publicKey || !isPractice) return;
    const k = `precall:practice-funded:${publicKey.toBase58()}`;
    if (window.localStorage.getItem(k)) return;
    window.localStorage.setItem(k, "1");
    void funds.run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey, isPractice]);
  const rank = (n: string) => (n === "Solflare" ? 0 : n === PracticeWalletName ? 1 : 2);
  const sorted = [...wallets].filter((w) => w.readyState !== WalletReadyState.Unsupported).sort((a, b) => rank(a.adapter.name) - rank(b.adapter.name));

  if (publicKey)
    return (
      <button onClick={() => { window.localStorage.removeItem(CONNECTED_FLAG); void disconnect(); }} className="min-h-10 rounded-[var(--radius-control)] border border-line bg-surface px-3 text-sm" aria-label={`Connected ${wallet?.adapter.name ?? "wallet"} ${publicKey.toBase58()}. Disconnect`}>
        {isPractice && <span className="mr-2 rounded bg-paper px-1.5 py-0.5 text-xs text-muted" title={PRACTICE_LABEL}>Test wallet</span>}
        <span className="num">{short(publicKey.toBase58())}</span>
      </button>
    );
  return (
    <div className="relative" ref={box}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" className="min-h-10 rounded-[var(--radius-control)] bg-ink px-4 text-sm font-medium text-white">
        {connecting ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-72 rounded-[var(--radius-card)] border border-line bg-surface p-2 shadow-[0_8px_24px_rgba(15,27,22,0.10)]">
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
                className="flex min-h-11 w-full items-center gap-2 rounded px-2 text-left text-sm hover:bg-paper"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.adapter.icon} alt="" width={20} height={20} />
                <span className="flex-1">
                  {w.adapter.name}
                  {w.adapter.name === PracticeWalletName && <span className="block text-xs text-muted">{PRACTICE_LABEL}</span>}
                </span>
                <span className="text-xs text-muted">{w.adapter.name === PracticeWalletName ? "" : ready ? "Detected" : "Install"}</span>
              </button>
            );
          })}
          <p className="px-2 pt-2 text-xs text-muted">In your wallet, switch the network to Devnet. Precall uses free test money only.</p>
          {err && <p className="px-2 pt-1 text-xs text-loss">{err}</p>}
        </div>
      )}
    </div>
  );
}
