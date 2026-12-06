"use client";
import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { ToastProvider } from "./Toast";

/** Solflare is registered explicitly and listed first; other Wallet Standard wallets are detected after it. */
export function Providers({ children }: { children: ReactNode }) {
  const endpoint = typeof window === "undefined" ? "http://localhost/api/rpc" : `${window.location.origin}/api/rpc`;
  const wallets = useMemo(() => [new SolflareWalletAdapter({ network: "devnet" as never })], []);
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect>
        <ToastProvider>{children}</ToastProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
