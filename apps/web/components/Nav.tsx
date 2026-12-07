"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  ["/", "Picks"],
  ["/analysts", "Analysts"],
  ["/my-calls", "My calls"],
  ["/proof", "Proof"],
  ["/traction", "Traction"],
  ["/about", "About"],
] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex gap-0.5 text-sm whitespace-nowrap sm:gap-1">
        {NAV.map(([href, label]) => {
          const active = href === "/" ? path === "/" || path.startsWith("/call") : path.startsWith(href);
          return (
            <li key={href}>
              <Link href={href} prefetch={href === "/my-calls" ? false : undefined} aria-current={active ? "page" : undefined} className={`inline-flex min-h-10 items-center rounded-[var(--radius-control)] px-2 sm:px-3 ${active ? "bg-paper font-medium text-ink" : "text-muted hover:text-ink"}`}>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
