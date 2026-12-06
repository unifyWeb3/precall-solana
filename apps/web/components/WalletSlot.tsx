"use client";
import { useLazyWallet } from "./Providers";

/** Header wallet button: a light placeholder until the wallet stack is loaded, then the real picker. */
export function WalletSlot({ full = false }: { full?: boolean }) {
  const { mod, request, openOnLoad } = useLazyWallet();
  if (mod) return <mod.WalletButton autoOpen={openOnLoad} />;
  return (
    <button onClick={() => request(true)} aria-haspopup="menu" className={`min-h-10 rounded-[var(--radius-control)] bg-ink px-4 text-sm font-medium text-white ${full ? "w-full" : ""}`}>
      Connect wallet
    </button>
  );
}
