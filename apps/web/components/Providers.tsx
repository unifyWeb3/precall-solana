"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ToastProvider } from "./Toast";

type WalletModule = typeof import("./wallet/WalletRoot");
const Ctx = createContext<{ mod: WalletModule | null; request: (open?: boolean) => void; openOnLoad: boolean }>({ mod: null, request: () => {}, openOnLoad: false });
export const useLazyWallet = () => useContext(Ctx);

/** Pages whose main action needs the wallet: the stack loads at once there. */
const NEEDS_WALLET = /^\/(call|my-calls)(\/|$)/;

/**
 * Toasts always; the wallet stack only when needed (a wallet page, a returning wallet user, or a
 * press on Connect). Until then useWallet() is not available: wallet-dependent UI waits for `mod`.
 */
export function Providers({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [mod, setMod] = useState<WalletModule | null>(null);
  const [openOnLoad, setOpenOnLoad] = useState(false);
  const request = useCallback((open = false) => {
    if (open) setOpenOnLoad(true);
    void import("./wallet/WalletRoot").then(setMod);
  }, []);
  useEffect(() => {
    let returning = false;
    try {
      returning = Boolean(localStorage.getItem("walletName"));
    } catch {
      /* storage blocked */
    }
    if (NEEDS_WALLET.test(path) || returning) request();
  }, [path, request]);
  const Root = mod?.WalletRoot;
  return (
    <Ctx.Provider value={{ mod, request, openOnLoad }}>
      <ToastProvider>{Root ? <Root>{children}</Root> : children}</ToastProvider>
    </Ctx.Provider>
  );
}

/** Renders children once the wallet stack is loaded; a skeleton until then. */
export function WalletReady({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  const { mod } = useLazyWallet();
  return mod ? <>{children}</> : <>{fallback ?? <div className="skeleton h-40 w-full" aria-label="Loading wallet" />}</>;
}
