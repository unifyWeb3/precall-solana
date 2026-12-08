// Build check: fails if a server-only secret (name or value) reaches the client bundle.
// Runs after `next build` over .next/static (everything shipped to browsers).
import fs from "node:fs";
import path from "node:path";

const NAMES = ["WEB_VIEW_KEY", "WEB_FAUCET_SECRET", "WEB_RPC_URL", "RPC_URL", "REVEAL_BACKUP_KEY", "NVIDIA_API_KEY"];
// Solana's public endpoints carry no key and are shipped to browsers on purpose (CI builds with one).
const PUBLIC_RPC = /^https:\/\/api\.(devnet|testnet|mainnet-beta)\.solana\.com\/?$/;
const values = NAMES.map((n) => process.env[n]).filter((v) => v && v.length >= 16 && !PUBLIC_RPC.test(v));
const root = path.resolve(import.meta.dirname, "../.next/static");
if (!fs.existsSync(root)) {
  console.error("check-client-secrets: .next/static missing; run next build first");
  process.exit(1);
}
const bad = [];
const walk = (d) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p);
    else {
      const s = fs.readFileSync(p, "utf8");
      for (const n of NAMES) if (s.includes(n)) bad.push(`${path.relative(root, p)}: mentions ${n}`);
      for (const v of values) if (s.includes(v)) bad.push(`${path.relative(root, p)}: contains a secret VALUE`);
      if (/api-key=/.test(s)) bad.push(`${path.relative(root, p)}: contains an RPC api-key`);
    }
  }
};
walk(root);
// Source check: no NEXT_PUBLIC_ variant of a secret, and secrets read only in server files.
const src = path.resolve(import.meta.dirname, "..");
const walkSrc = (d) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    if (["node_modules", ".next", "scripts"].includes(f.name)) continue;
    const p = path.join(d, f.name);
    if (f.isDirectory()) walkSrc(p);
    else if (/\.(ts|tsx)$/.test(f.name)) {
      const s = fs.readFileSync(p, "utf8");
      for (const n of NAMES) if (s.includes(`NEXT_PUBLIC_${n}`)) bad.push(`${path.relative(src, p)}: NEXT_PUBLIC_${n}`);
      if (/^\s*["']use client["']/.test(s) && NAMES.some((n) => s.includes(`process.env.${n}`))) bad.push(`${path.relative(src, p)}: client component reads a secret`);
    }
  }
};
walkSrc(src);
if (bad.length) {
  console.error("check-client-secrets FAILED:\n" + bad.join("\n"));
  process.exit(1);
}
console.log(`check-client-secrets OK (${NAMES.length} names, ${values.length} values checked against .next/static)`);
