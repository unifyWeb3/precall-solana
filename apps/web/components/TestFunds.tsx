"use client";
import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useToast } from "./Toast";

export const FAUCET_EMPTY = "The faucet is empty today. Try again tomorrow or connect Solflare.";

/** One request: 1000 test USDC from the pm-AMM devnet faucet + a small devnet SOL drip for fees. */
export function useTestFunds() {
  const { publicKey } = useWallet();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!publicKey) return;
    setBusy(true);
    try {
      const r = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: publicKey.toBase58() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 429 ? "Please wait 20 seconds between requests." : (j.error ?? `Faucet error (HTTP ${r.status})`));
      if (j.empty) {
        // The site faucet is out for today (daily cap or balance): one plain message, not an error.
        if (j.usdc?.signature) toast({ tone: "ok", text: `${j.usdc.amount ?? 1000} test USDC sent to your wallet.`, sig: j.usdc.signature });
        toast({ tone: "info", text: FAUCET_EMPTY });
        window.dispatchEvent(new Event("precall:funds"));
        return;
      }
      if (j.usdc?.signature) toast({ tone: "ok", text: `${j.usdc.amount ?? 1000} test USDC sent to your wallet.`, sig: j.usdc.signature });
      else toast({ tone: "info", text: `Test USDC not sent: ${j.usdc?.error ?? "the faucet did not answer"}. You may already have enough.` });
      if (j.sol?.signature) toast({ tone: "ok", text: `${j.sol.amount} devnet SOL sent for network fees.`, sig: j.sol.signature });
      else if (j.sol?.skipped && !/already has/.test(j.sol.skipped)) toast({ tone: "info", text: `Devnet SOL: ${j.sol.skipped}.` });
      window.dispatchEvent(new Event("precall:funds"));
    } catch (e) {
      toast({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}

export function TestFundsButton({ className = "" }: { className?: string }) {
  const { publicKey } = useWallet();
  const { run, busy } = useTestFunds();
  if (!publicKey) return null;
  return (
    <button disabled={busy} onClick={() => void run()} className={`min-h-10 rounded-[var(--radius-control)] border border-ink px-4 text-sm font-medium disabled:opacity-60 ${className}`}>
      {busy ? "Sending test funds…" : "Get test funds"}
    </button>
  );
}
