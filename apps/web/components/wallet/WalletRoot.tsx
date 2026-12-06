"use client";
// The wallet stack (web3.js, wallet adapter, Solflare SDK): loaded on demand by components/Providers.tsx
// so pages that don't need a wallet stay light. Solflare is registered explicitly and listed first;
// other Wallet Standard wallets are detected after it.
import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
export { WalletButton } from "../WalletButton";

export function WalletRoot({ children }: { children: ReactNode }) {
  const endpoint = typeof window === "undefined" ? "http://localhost/api/rpc" : `${window.location.origin}/api/rpc`;
  const wallets = useMemo(() => [new SolflareWalletAdapter({ network: "devnet" as never })], []);
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect>
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
