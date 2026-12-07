// Which pm-AMM groups and calls the worker settles, and the fixture behind each one. Built from the
// committed run records, so it survives a restart and needs no database:
//   research/evidence/publish-*.json    real council runs (dryRun false): fixture, group, calls
//   research/evidence/rehearsal-*.json  REHEARSAL markets on past matches (never live calls)
import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { DESK_GATES, type DeskId } from "../council/gates.config.ts";
import type { KeyName } from "../../../../scripts/keys.ts";
import type { FixtureRef } from "./sources.ts";

const EVIDENCE = path.resolve(import.meta.dirname, "../../../../research/evidence");

export interface RegCall {
  call: string;
  /** Key file of the desk authority (desk-sharp, desk-volume, desk-test-a ...). */
  deskKey: KeyName;
  deskName: string;
}
export interface RegGroup {
  group: string;
  fixture: FixtureRef;
  kind: "real" | "rehearsal" | "practice";
  label: string;
  calls: RegCall[];
  source: string;
  /** Practice rounds only (src/practice/rounds.ts): result from the block-hash rule, never from result sources. */
  practice?: { endTs: number };
}

interface RunFile {
  dryRun?: boolean;
  kind?: "rehearsal";
  reports?: { fixture: FixtureRef & { league: string }; group?: string; label?: string; decisions?: { desk: string; call?: string; signature?: string }[] }[];
}

const deskKeyOf = (desk: string): { key: KeyName; name: string } => {
  const d = DESK_GATES[desk as DeskId];
  return d ? { key: d.key as KeyName, name: d.name } : { key: desk as KeyName, name: desk };
};

export function loadRegistry(dir = EVIDENCE): Map<string, RegGroup> {
  const out = new Map<string, RegGroup>();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => /^(publish|rehearsal)-.*\.json$/.test(x)).sort()) {
    let j: RunFile;
    try {
      j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as RunFile;
    } catch {
      continue;
    }
    if (j.dryRun) continue;
    const kind = f.startsWith("rehearsal-") || j.kind === "rehearsal" ? "rehearsal" : "real";
    for (const r of j.reports ?? []) {
      if (!r.group) continue;
      new PublicKey(r.group); // throws on garbage
      const g = out.get(r.group) ?? { group: r.group, fixture: r.fixture, kind, label: r.label ?? `${r.fixture.home} v ${r.fixture.away}`, calls: [], source: f };
      for (const d of r.decisions ?? []) {
        if (!d.call || !d.signature) continue;
        if (g.calls.some((c) => c.call === d.call)) continue;
        const k = deskKeyOf(d.desk);
        g.calls.push({ call: d.call, deskKey: k.key, deskName: k.name });
      }
      out.set(r.group, g);
    }
  }
  return out;
}
