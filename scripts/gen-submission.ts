// Fill ../research/SUBMISSION.template.md with values from docs/CLAIMS.md and write ../research/SUBMISSION.md.
// Placeholders: {{id}} = the claim's value; {{id#k}} = the k-th part of a "a / b / c" value, with any
// trailing "(...)" removed; {{at}} = when CLAIMS.md was generated. Fails on an unknown placeholder
// or when a description is over the form's limit. Run `pnpm claims:write` first for fresh live values.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const R = path.resolve(ROOT, "../research");
const claimsMd = fs.readFileSync(path.join(ROOT, "docs/CLAIMS.md"), "utf8");
const at = /at (\d{4}-\d\d-\d\d \d\d:\d\d UTC)/.exec(claimsMd)?.[1] ?? "unknown";
const claims = new Map(
  claimsMd.split("\n").filter((l) => l.startsWith("| `")).map((l) => {
    const c = l.split(" | ");
    return [c[0]!.replace(/^\| `|`$/g, ""), c[3]!] as [string, string];
  }),
);
const missing: string[] = [];
const out = fs.readFileSync(path.join(R, "SUBMISSION.template.md"), "utf8").replace(/\{\{([\w.]+)(?:#(\d+))?\}\}/g, (_, id: string, k?: string) => {
  if (id === "at") return at;
  const v = claims.get(id);
  if (v === undefined) {
    missing.push(id);
    return `{{${id}}}`;
  }
  if (k === undefined) return v;
  const part = v.split(" / ")[Number(k)];
  if (part === undefined) {
    missing.push(`${id}#${k}`);
    return `{{${id}#${k}}}`;
  }
  return part.replace(/\s*\(.*\)$/, "");
});
if (missing.length) throw new Error(`unknown placeholders: ${missing.join(", ")}`);
const between = (a: string, b: string) => out.split(a)[1]!.split(b)[0]!.trim();
const short = between("SHORT_START", "SHORT_END");
const long = between("LONG_START", "LONG_END");
fs.writeFileSync(path.join(R, "SUBMISSION.md"), out);
// Long description budget 4,800 (the form allows 5,000): headroom so regenerated numbers can't push it over.
console.log(`SUBMISSION.md written from CLAIMS.md (${at}): short ${short.length}/280, long ${long.length}/4800 (form limit 5000)`);
if (short.length > 280 || long.length > 4800) process.exit(1);
