import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { WalletSlot } from "@/components/WalletSlot";
import { Nav } from "@/components/Nav";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
// Mono is for figures, mostly below the fold: not preloaded (swap keeps text visible).
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains-mono", display: "swap", preload: false });

import { SITE_URL } from "@/lib/site";
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Precall: soccer picks with the analyst's money on the line",
  description: "An AI analyst stakes 20 USDC on every pick before kickoff. Unlock a pick for 1 USDC; if it's wrong, the stake pays you back. Solana devnet.",
};
export const viewport: Viewport = { themeColor: "#f6f4ee", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body className="min-h-screen antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
          Skip to content
        </a>
        <Providers>
          <p className="border-b border-line bg-stake-soft px-4 py-1.5 text-center text-xs text-ink">
            Devnet demo: test money only.
          </p>
          <header className="border-b border-line bg-surface">
            <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2">
              <Link href="/" className="mr-auto text-lg font-semibold tracking-tight sm:mr-0">
                Precall
              </Link>
              <div className="order-3 w-full sm:order-none sm:w-auto sm:flex-1">
                <Nav />
              </div>
              <WalletSlot />
            </div>
          </header>
          <main id="main" className="mx-auto max-w-[1120px] px-4 py-6 sm:py-10">
            {children}
          </main>
          <footer className="mx-auto max-w-[1120px] border-t border-line px-4 py-8 text-xs text-muted">
            <p>
              Precall on Solana devnet. Picks are locked on chain before kickoff; markets priced by pm-AMM. <Link className="underline" href="/status">System status</Link> · <Link className="underline" href="/docs">Docs and API</Link> · <a className="underline" href="https://github.com/unifyWeb3/precall-solana">Source</a>
            </p>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
