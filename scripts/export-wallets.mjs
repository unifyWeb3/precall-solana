// Copy the Own and Confirmed-outside tables of ../research/OWN_WALLETS.md into docs/OWN_WALLETS.md
// (approved by the user 2026-12-08: devnet addresses and labels only, no names or emails). The
// "Under review" section is not exported. Fails if a row holds anything that looks like an email.
// Run before every web deploy (scripts/deploy-web.sh does). Usage: node scripts/export-wallets.mjs
import fs from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const src = path.resolve(root, "../research/OWN_WALLETS.md");
const out = path.join(root, "docs/OWN_WALLETS.md");
if (!fs.existsSync(src)) {
  console.log("export-wallets: ../research/OWN_WALLETS.md not found; keeping docs/OWN_WALLETS.md as committed");
  process.exit(0);
}
const sections = { own: [], outside: [] };
let cur = null;
for (const line of fs.readFileSync(src, "utf8").split("\n")) {
  if (/^#+\s/.test(line)) cur = /^#+\s*own/i.test(line) ? "own" : /confirmed outside/i.test(line) ? "outside" : null;
  if (!cur || !line.trim().startsWith("|")) continue;
  const m = /\b([1-9A-HJ-NP-Za-km-z]{32,44})\b/.exec(line);
  if (!m) continue;
  if (/@[\w-]+\.\w|mainnet/i.test(line)) throw new Error(`export-wallets: row for ${m[1]} mentions an email or mainnet; not exported`);
  sections[cur].push(line.trim());
}
const table = (rows, head) => `${head}\n${rows.join("\n") || "| (none) | | |"}\n`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(
  out,
  `# Our wallets (Solana devnet)\n\nExported from the team's wallet list by \`scripts/export-wallets.mjs\`. Devnet addresses and labels only.\nThe Traction page and \`pnpm traction:report\` never count these. Project keys (analysts, treasury, resolver, faucet and so on) are also excluded through \`HOUSE_WALLETS\` in \`apps/web/lib/config.ts\`.\n\n## Own (excluded)\n\n${table(sections.own, "| Address | Wallet | Note |\n|---|---|---|")}\n## Confirmed outside (counted)\n\nA wallet moves here only when the team confirms in writing that nobody on it controls it.\n\n${table(sections.outside, "| Address | Who | Evidence |\n|---|---|---|")}`,
);
console.log(`export-wallets: ${sections.own.length} own, ${sections.outside.length} confirmed outside`);
