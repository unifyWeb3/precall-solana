/** First-run help: Solflare's network switch. Path from Solflare's help article (dated 2025-03-19):
 *  "the settings menu ... the "Network" option ... switch between Solana mainnet, devnet and testnet".
 *  A connected wallet doesn't tell the site its network, so this stays collapsed under Connect. */
import { PRECALL_PROGRAM_ID, explorerAccount } from "@/lib/config";

const PHANTOM_DOCS = "https://docs.phantom.com/developer-powertools/testnet-mode"; // "Settings → Developer Settings → Testnet Mode"
const SOLFLARE_HELP = "https://help.solflare.com/en/articles/6328814-differences-between-mainnet-devnet-and-testnet-and-how-to-switch-between-on-solflare";

export function DevnetGuide() {
  return (
    <details className="rounded-[var(--radius-control)] border border-line bg-surface p-3 text-sm">
      <summary className="cursor-pointer font-medium">Switch your wallet to devnet (Solflare, Phantom)</summary>
      <p className="mt-2 font-medium">Solflare</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
        <li>Open Solflare and go to its settings menu.</li>
        <li>Choose &ldquo;Network&rdquo;.</li>
        <li>Pick &ldquo;Devnet&rdquo;. Devnet tokens are for testing and have no real value.</li>
      </ol>
      <p className="mt-2 text-xs text-muted">
        Steps from{" "}
        <a className="underline" href={SOLFLARE_HELP} target="_blank" rel="noreferrer">
          Solflare&apos;s help article
        </a>
        .
      </p>
      <p className="mt-3 font-medium">Phantom</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted">
        <li>Open Phantom&apos;s Settings, then Developer Settings.</li>
        <li>Turn on Testnet Mode.</li>
        <li>Choose Solana Devnet.</li>
      </ol>
      <p className="mt-2 text-xs text-muted">
        Steps from{" "}
        <a className="underline" href={PHANTOM_DOCS} target="_blank" rel="noreferrer">
          Phantom&apos;s docs
        </a>
        . Without devnet selected, your wallet can&apos;t preview these transactions and may warn about them.
      </p>
    </details>
  );
}

/** Honest context for a wallet caution screen: what this app is and how to check it. Never asks the
 *  user to ignore a warning. */
export function WalletWarningNote() {
  return (
    <details className="rounded-[var(--radius-control)] border border-line bg-surface p-3 text-sm">
      <summary className="cursor-pointer font-medium">Seeing a wallet warning?</summary>
      <div className="mt-2 space-y-2 text-muted">
        <p>Precall is a new app on Solana devnet, on a new web address, and some wallets show a caution screen for sites they don&apos;t know yet.</p>
        <p>Everything here uses free test money with no real value: devnet SOL and test USDC. Your wallet shows each transaction before you approve it, and every page links its transactions on Solscan.</p>
        <p>
          You can check the{" "}
          <a className="underline" href="https://github.com/unifyWeb3/precall-solana" target="_blank" rel="noreferrer">
            source code
          </a>{" "}
          and the{" "}
          <a className="underline" href={explorerAccount(PRECALL_PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
            program on Solscan
          </a>
          . If you&apos;d rather not connect, every pick, result and payout is readable without a wallet.
        </p>
      </div>
    </details>
  );
}
