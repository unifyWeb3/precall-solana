"use client";
import { useEffect, useId, useRef, useState } from "react";
import { TERMS, type TermKey } from "@/lib/copy";
import { Icon } from "./Icon";

/** A word with its plain definition: tap or focus to open, Escape or tap elsewhere to close. */
export function Term({ k, children, chip = false }: { k: TermKey; children?: React.ReactNode; chip?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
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
  const t = TERMS[k];
  return (
    <span ref={box} className="relative inline-block">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={chip ? "inline-flex min-h-7 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-xs text-muted hover:text-ink" : "cursor-help underline decoration-muted decoration-dotted underline-offset-4"}
      >
        {children ?? t.label}
        {chip && <Icon name="info" className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <span id={id} role="note" className="absolute left-0 top-full z-30 mt-2 block w-[min(18rem,80vw)] rounded-[var(--radius-control)] border border-line bg-surface p-3 text-left text-sm font-normal leading-snug text-ink shadow-[0_8px_24px_rgba(15,27,22,0.10)]">
          <strong className="block font-semibold">{t.label}</strong>
          {t.def}
        </span>
      )}
    </span>
  );
}
