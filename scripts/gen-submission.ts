// Fill ../research/SUBMISSION.template.md with values from docs/CLAIMS.md and write ../research/SUBMISSION.md.
// Placeholders: {{id}} = the claim's value; {{id#k}} = the k-th part of a "a / b / c" value, with any
// trailing "(...)" removed; {{at}} = when CLAIMS.md was generated; {{PRIOR_WORK}} = ../research/PRIOR_WORK.txt
// (the user-approved prior-work sentence) or a visible PENDING marker. Fails on an unknown placeholder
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
const prior = path.join(R, "PRIOR_WORK.txt");
const PRIOR = fs.existsSync(prior) ? fs.readFileSync(prior, "utf8").trim() : "**[PENDING USER APPROVAL: prior-work sentence. The rules say: \"Building on an existing project? Say in your description what you added during the hackathon.\"]**";
const missing: string[] = [];
const out = fs.readFileSync(path.join(R, "SUBMISSION.template.md"), "utf8").replace(/\{\{([\w.]+)(?:#(\d+))?\}\}/g, (_, id: string, k?: string) => {
  if (id === "at") return at;
  if (id === "PRIOR_WORK") return PRIOR;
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
console.log(`SUBMISSION.md written from CLAIMS.md (${at}): short ${short.length}/280, long ${long.length}/5000${fs.existsSync(prior) ? "" : "; prior-work sentence PENDING"}`);
if (short.length > 280 || long.length > 5000) process.exit(1);
