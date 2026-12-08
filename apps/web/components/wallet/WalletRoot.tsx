"use client";
// The wallet stack (web3.js, wallet adapter, Solflare SDK): loaded on demand by components/Providers.tsx
// so pages that don't need a wallet stay light. Solflare is registered explicitly and listed first;
// other Wallet Standard wallets are detected after it.
import { useCallback, useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { PracticeWalletAdapter, PRACTICE_WALLET_ENABLED } from "./PracticeWallet";
export { WalletButton } from "../WalletButton";
const CONNECTED_FLAG = "precall:connected-before"; // same key as WalletButton

export function WalletRoot({ children }: { children: ReactNode }) {
  const endpoint = typeof window === "undefined" ? "http://localhost/api/rpc" : `${window.location.origin}/api/rpc`;
  const wallets = useMemo(() => [new SolflareWalletAdapter({ network: "devnet" as never }), ...(PRACTICE_WALLET_ENABLED ? [new PracticeWalletAdapter()] : [])], []);
  // Connect only on click. A silent reconnect happens only for a wallet this browser connected here
  // before (the user clicked Connect and approved); never on a first visit.
  const autoConnect = useCallback(async () => typeof window !== "undefined" && window.localStorage.getItem(CONNECTED_FLAG) === "1", []);
  const onError = useCallback(() => window.localStorage.removeItem(CONNECTED_FLAG), []);
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect={autoConnect} onError={onError}>
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
