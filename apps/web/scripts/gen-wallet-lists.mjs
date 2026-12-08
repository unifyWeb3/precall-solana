// Build step: snapshot docs/OWN_WALLETS.md (committed; exported by scripts/export-wallets.mjs) into lib/wallet-lists.generated.json
// (gitignored) so the Traction page applies the same own / confirmed-outside lists as
// scripts/traction-report.ts. Without the file (e.g. a fresh clone) the lists are empty: every
// non-project wallet is then "unknown" and nothing is counted as outside.
import fs from "node:fs";
import path from "node:path";
const src = path.resolve(import.meta.dirname, "../../../docs/OWN_WALLETS.md");
const out = path.resolve(import.meta.dirname, "../lib/wallet-lists.generated.json");
const md = fs.existsSync(src) ? fs.readFileSync(src, "utf8") : "";
fs.writeFileSync(out, JSON.stringify({ md, source: fs.existsSync(src) ? "docs/OWN_WALLETS.md" : "none", at: new Date().toISOString() }) + "\n");
console.log(`wallet lists: ${md ? "docs/OWN_WALLETS.md" : "none (empty lists)"}`);
