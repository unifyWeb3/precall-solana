/** First-run help: Solflare's network switch. Path from Solflare's help article (dated 2025-03-19):
 *  "the settings menu ... the "Network" option ... switch between Solana mainnet, devnet and testnet".
 *  A connected wallet doesn't tell the site its network, so this stays collapsed under Connect. */
const SOLFLARE_HELP = "https://help.solflare.com/en/articles/6328814-differences-between-mainnet-devnet-and-testnet-and-how-to-switch-between-on-solflare";

export function DevnetGuide() {
  return (
    <details className="rounded-[var(--radius-control)] border border-line bg-surface p-3 text-sm">
      <summary className="cursor-pointer font-medium">Switch Solflare to devnet</summary>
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
        . Other wallets have a similar network setting.
      </p>
    </details>
  );
}
