"use client";
import { createContext, useCallback, useContext, useState } from "react";
import { explorerTx } from "@/lib/config";
import { Icon } from "./Icon";

type Toast = { id: number; tone: "ok" | "error" | "info"; text: string; sig?: string };
const Ctx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(Ctx);

/** Quiet confirmations bottom-right (bottom on phones), each with its Solscan link. Announced politely. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-2), { ...t, id }]);
    setTimeout(() => setItems((x) => x.filter((y) => y.id !== id)), t.tone === "error" ? 12_000 : 8_000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex flex-col items-end gap-2 sm:left-auto sm:right-4 sm:w-96">
        {items.map((t) => (
          <div key={t.id} role={t.tone === "error" ? "alert" : "status"} className={`pointer-events-auto flex w-full items-start gap-2 rounded-[var(--radius-control)] border bg-surface p-3 text-sm shadow-[0_8px_24px_rgba(15,27,22,0.10)] ${t.tone === "error" ? "border-loss/50" : "border-line"}`}>
            <Icon name={t.tone === "ok" ? "check" : t.tone === "error" ? "x" : "info"} className={`mt-0.5 h-4 w-4 ${t.tone === "ok" ? "text-pitch" : t.tone === "error" ? "text-loss" : "text-muted"}`} />
            <div className="flex-1">
              <p>{t.text}</p>
              {t.sig && (
                <a href={explorerTx(t.sig)} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted underline">
                  View on Solscan <Icon name="external" className="h-3 w-3" />
                </a>
              )}
            </div>
            <button onClick={() => setItems((x) => x.filter((y) => y.id !== t.id))} aria-label="Dismiss" className="-m-1 p-1 text-muted hover:text-ink">
              <Icon name="x" className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
