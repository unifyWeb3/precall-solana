"use client";
import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { explorerTx } from "@/lib/config";

/** One click: 1000 test USDC from the pm-AMM devnet faucet + 0.03 devnet SOL for fees. */
export function TestFunds() {
  const { publicKey } = useWallet();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState<string>("");
  const [links, setLinks] = useState<string[]>([]);
  if (!publicKey) return null;
  return (
    <div className="flex items-center gap-2">
      <button
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          setMsg("");
          try {
            const r = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: publicKey.toBase58() }) });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
            const parts: string[] = [];
            const l: string[] = [];
            if (j.usdc?.signature) {
              parts.push(`${j.usdc.amount ?? 1000} test USDC`);
              l.push(j.usdc.signature);
            } else parts.push(`USDC: ${j.usdc?.error ?? "not sent"}`);
            if (j.sol?.signature) {
              parts.push(`${j.sol.amount} SOL`);
              l.push(j.sol.signature);
            } else if (j.sol?.skipped) parts.push(`SOL: ${j.sol.skipped}`);
            setMsg(parts.join(" · "));
            setLinks(l);
            setState(j.usdc?.signature || j.sol?.signature ? "done" : "error");
            if (j.usdc?.signature || j.sol?.signature) window.dispatchEvent(new Event("precall:funds"));
          } catch (e) {
            setMsg((e as Error).message);
            setState("error");
          }
        }}
        className="rounded-md border border-pitch px-3 py-1.5 text-sm font-medium text-pitch disabled:opacity-60"
      >
        {state === "busy" ? "Sending test funds…" : "Get test funds"}
      </button>
      {msg && (
        <span role="status" className={`text-xs ${state === "error" ? "text-loss" : "text-muted"}`}>
          {msg}{" "}
          {links.map((s, i) => (
            <a key={s} href={explorerTx(s)} target="_blank" rel="noreferrer" className="underline">
              tx{links.length > 1 ? i + 1 : ""}
            </a>
          ))}
        </span>
      )}
    </div>
  );
}
