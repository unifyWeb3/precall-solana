import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { WalletButton } from "@/components/WalletButton";
import { TestFunds } from "@/components/TestFunds";

export const metadata: Metadata = {
  title: "Precall: bonded soccer calls on Solana",
  description: "A desk bonds USDC behind each pre-match call. Unlock it before kickoff; if the call is wrong, the bond pays you back.",
};

const NAV = [
  ["/", "Today"],
  ["/desks", "Desks"],
  ["/my-calls", "My calls"],
  ["/traction", "Traction"],
  ["/how-it-works", "How it works"],
] as const;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <Providers>
          <header className="border-b border-line bg-card">
            <div className="mx-auto flex max-w-[1100px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
              <Link href="/" className="text-lg font-semibold tracking-tight">
                Precall <span className="text-xs font-normal text-muted">devnet</span>
              </Link>
              <nav aria-label="Main" className="flex flex-wrap gap-4 text-sm">
                {NAV.map(([href, label]) => (
                  <Link key={href} href={href} className="text-muted hover:text-ink">
                    {label}
                  </Link>
                ))}
              </nav>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <TestFunds />
                <WalletButton />
              </div>
            </div>
          </header>
          <main className="mx-auto max-w-[1100px] px-4 py-6">{children}</main>
          <footer className="mx-auto max-w-[1100px] px-4 pb-10 text-xs text-muted">Solana devnet · test USDC only · picks are hash-committed on chain before kickoff.</footer>
        </Providers>
      </body>
    </html>
  );
}
