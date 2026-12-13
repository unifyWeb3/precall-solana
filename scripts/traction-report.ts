// Auditable traction report: every wallet that touched our calls, markets or web faucet, with its
// status (outside / unknown / own), the reason, first and last activity, how it was funded and each
// action with its signature. Same counting code as the Traction page (apps/web/lib/traction-core.ts).
//   npx tsx --env-file=.env scripts/traction-report.ts [--json]
// Wallet lists: docs/OWN_WALLETS.md (+ project keys from HOUSE_WALLETS in apps/web/lib/config.ts).
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { PM_AMM_PROGRAM_ID } from "../packages/sdk/src/pmAmm.ts";
import { DESKS, HOUSE_WALLETS, RESOLVER, USDC_MINT, WEB_FAUCET, deskPda } from "../apps/web/lib/config.ts";
import { loadRegistry } from "../apps/worker/src/results/registry.ts";
import { classify, collectActivity, linkage, parseWalletLists, statusOf, type MarketRef, type WalletActivity } from "../apps/web/lib/traction-core.ts";
import { retryingFetch } from "./rpc-retry.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const ROOT = path.resolve(import.meta.dirname, "..");
// RPC: first of RPC_URLS, else the public devnet endpoint (slower: rate-limited), so a clean clone runs it.
const conn = new Connection(process.env.RPC_URLS?.split(",")[0] ?? "https://api.devnet.solana.com", { commitment: "confirmed", fetch: retryingFetch });
const program: Any = new Program(idl as never, new AnchorProvider(conn, new Wallet(Keypair.generate()), {}));
const pm = PmAmmClient.readOnly(conn, PM_AMM_PROGRAM_ID, USDC_MINT);
const redact = (s: string) => s.replace(/api-key=[A-Za-z0-9-]+/g, "api-key=REDACTED");

const base: Record<string, string> = {};
for (const a of HOUSE_WALLETS) base[a] = "project key (keys/, HOUSE_WALLETS)";
const mdPath = path.join(ROOT, "docs/OWN_WALLETS.md");
const lists = parseWalletLists(fs.existsSync(mdPath) ? fs.readFileSync(mdPath, "utf8") : "", base);

// Every call the program holds (open Calls + permanent CallRecords). Live desks with a real fixture
// label are "real"; rehearsal / test-market / practice calls and non-live desks are "practice".
const liveDesks = new Set(DESKS.map((d) => deskPda(d.authority).toBase58()));
const [calls, records] = await Promise.all([program.account.call.all(), program.account.callRecord.all()]);
const label = new Map<string, string>();
const text = (v: unknown) => (Array.isArray(v) ? Buffer.from(v as number[]).toString("utf8").replace(/\0+$/, "") : String(v ?? ""));
for (const r of records) label.set(r.account.call.toBase58(), text(r.account.label));
const markets: MarketRef[] = [];
const seen = new Set<string>();
for (const x of [...calls.map((c: Any) => ({ call: c.publicKey.toBase58(), desk: c.account.desk.toBase58(), group: c.account.marketGroup.toBase58() })), ...records.map((r: Any) => ({ call: r.account.call.toBase58(), desk: r.account.desk.toBase58(), group: r.account.marketGroup.toBase58() }))]) {
  if (seen.has(x.call)) continue;
  seen.add(x.call);
  const lb = label.get(x.call) ?? "";
  const practice = !liveDesks.has(x.desk) || /REHEARSAL|TEST MARKET|practice/i.test(lb);
  const gm = (await pm.accounts.groupMarket.fetch(new PublicKey(x.group)).catch(() => null)) as Any;
  markets.push({ call: x.call, group: x.group, legs: gm ? gm.legs.slice(0, gm.legCount).map((l: PublicKey) => l.toBase58()) : [], label: lb || x.call.slice(0, 8), kind: practice ? "practice" : "real" });
}

// Closed calls from before CallRecords existed (the rehearsal): from the worker's run registry.
for (const g of loadRegistry().values()) {
  const gm = (await pm.accounts.groupMarket.fetch(new PublicKey(g.group)).catch(() => null)) as Any;
  for (const c of g.calls) {
    if (seen.has(c.call)) continue;
    seen.add(c.call);
    markets.push({ call: c.call, group: g.group, legs: gm ? gm.legs.slice(0, gm.legCount).map((l: PublicKey) => l.toBase58()) : [], label: g.label, kind: g.kind === "real" ? "real" : "practice" });
  }
}

/** Payers that are public faucets, not people (checked 2026-12-06). */
const KNOWN_FUNDERS: Record<string, string> = {
  EftrgEw3B744jSihxjrWcX7pW7Y6WTxBJw7RhrGbU2vi: "public pm-AMM faucet (mUSDC mint authority, DOSSIER section H)",
  dev2JBjyB5CshoGsiJCwzdmJYiEUwAXMdqDR7txoFBJ: "public devnet SOL faucet (5.7M SOL, ~1000 payouts a day)",
};
const activity = await collectActivity(conn, markets, { usdcMint: USDC_MINT.toBase58(), faucet: WEB_FAUCET.toBase58(), creator: RESOLVER.toBase58() });

/** Oldest incoming SOL / USDC transfers of a wallet: who paid it (signer of the funding tx). */
async function funding(wallet: string): Promise<string[]> {
  const sigs = (await conn.getSignaturesForAddress(new PublicKey(wallet), { limit: 1000 }, "confirmed")).filter((s) => !s.err).reverse().slice(0, 12);
  const txs = await conn.getParsedTransactions(sigs.map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const out: string[] = [];
  for (const tx of txs) {
    if (!tx?.meta) continue;
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
    const payer = keys[0]!;
    if (payer === wallet) continue; // own tx, not funding
    const i = keys.indexOf(wallet);
    const sol = i >= 0 ? (tx.meta.postBalances[i]! - tx.meta.preBalances[i]!) / LAMPORTS_PER_SOL : 0;
    const pre = tx.meta.preTokenBalances?.find((b) => b.owner === wallet && b.mint === USDC_MINT.toBase58());
    const post = tx.meta.postTokenBalances?.find((b) => b.owner === wallet && b.mint === USDC_MINT.toBase58());
    const usdc = (Number(post?.uiTokenAmount.amount ?? 0) - Number(pre?.uiTokenAmount.amount ?? 0)) / 1e6;
    if (sol <= 0 && usdc <= 0) continue;
    const who = lists.own[payer] !== undefined ? `OWN (${lists.own[payer]})` : KNOWN_FUNDERS[payer] ? `${payer.slice(0, 8)}… = ${KNOWN_FUNDERS[payer]}` : `${payer} (unidentified)`;
    out.push(`${new Date((tx.blockTime ?? 0) * 1000).toISOString().slice(0, 16)}Z ${sol > 0 ? `+${sol.toFixed(4)} SOL ` : ""}${usdc > 0 ? `+${usdc} mUSDC ` : ""}from ${who} (tx ${tx.transaction.signatures[0]!.slice(0, 12)}…)`);
  }
  return out.length ? out : ["no incoming transfer from another payer in its first 12 txs"];
}

const reason = (w: string) => {
  const s = statusOf(w, lists);
  return s === "own" ? `EXCLUDED: own (${lists.own[w]})` : s === "outside" ? `COUNTED: confirmed outside (${lists.outside[w]})` : "NOT COUNTED: unknown (not confirmed outside)";
};
const day = (t: number) => new Date(t * 1000).toISOString().replace(".000", "");
const rows: (WalletActivity & { status: string; reason: string; funding: string[] })[] = [];
for (const w of [...activity.values()].sort((a, b) => a.first - b.first)) rows.push({ ...w, status: statusOf(w.wallet, lists), reason: reason(w.wallet), funding: statusOf(w.wallet, lists) === "own" ? [] : await funding(w.wallet) });

const pulled = new Date().toISOString();
const all = classify(activity, lists);
const real = classify(activity, lists, "real");
const practice = classify(activity, lists, "practice");
const links = await linkage(conn, all.unknown.active.map((w) => w.wallet), lists, { faucet: WEB_FAUCET.toBase58(), usdcMint: USDC_MINT.toBase58() });
const notLinked = all.unknown.active.filter((w) => !links.get(w.wallet));
if (process.argv.includes("--json")) {
  const linked = all.unknown.active.filter((w) => links.get(w.wallet)).map((w) => ({ wallet: w.wallet, why: links.get(w.wallet) }));
  // Await the write drain before exiting: console.log + process.exit truncates large output
  // to a pipe (claims:verify captures this via execFileSync; the JSON outgrew the pipe buffer
  // at ~146 KB and claims died mid-document).
  await new Promise<void>((resolve, reject) => process.stdout.write(JSON.stringify({ pulled, markets, rows, real, practice, all, notLinked: notLinked.map((w) => w.wallet), linked }, null, 2) + "\n", (e) => (e ? reject(e) : resolve())));
  process.exit(0);
}
console.log(`Traction report, pulled ${pulled} from ${redact(conn.rpcEndpoint).replace(/\?.*/, "")} (devnet)`);
console.log(`Markets scanned: ${markets.length} (${markets.filter((m) => m.kind === "real").length} real, ${markets.filter((m) => m.kind === "practice").length} practice/rehearsal)\n`);
console.log(`HEADLINE confirmed outside wallets that unlocked or traded (any market): ${all.outside.active.length} = ${real.outside.active.length} on real matches, ${practice.outside.active.length} on practice rounds (a wallet can be in both)`);
console.log(`OUTSIDE, NOT LINKED TO US (not counted): ${notLinked.length} ${notLinked.map((w) => w.wallet).join(", ")}`);
for (const w of all.unknown.active.filter((x) => links.get(x.wallet))) console.log(`  linked, excluded: ${w.wallet} (${links.get(w.wallet)})`);
console.log(`OURS (never counted): ${all.own.active.length}`);
console.log(`pm-AMM trading by wallets that aren't ours: ${(all.outside.volumeUsdc + all.unknown.volumeUsdc).toFixed(2)} USDC volume, ${(all.outside.feesUsdc + all.unknown.feesUsdc).toFixed(2)} USDC fees, ${all.outside.trades + all.unknown.trades} trades`);
console.log(`Took test funds only (not counted): ${all.outside.faucetOnly.length + all.unknown.faucetOnly.length}\n`);
for (const [name, b] of [["Confirmed outside, real matches", real.outside], ["Unconfirmed, real matches (not counted)", real.unknown], ["Unconfirmed, practice (not counted)", practice.unknown], ["Own test activity", all.own]] as const)
  console.log(`${name}: ${b.active.length} wallets that unlocked or traded (${b.unlocks} unlocks, ${b.trades} trades, ${b.volumeUsdc.toFixed(2)} mUSDC volume, ${b.feesUsdc.toFixed(2)} mUSDC fees); ${b.faucetOnly.length} faucet-only wallets`);
console.log("(own line: everything)\n");
for (const r of rows) {
  if (r.status === "own" && !process.argv.includes("--own")) continue;
  console.log(`${r.wallet}\n  ${r.reason}\n  first ${day(r.first)}  last ${day(r.last)}`);
  for (const f of r.funding) console.log(`  funded: ${f}`);
  for (const a of r.acts.sort((x, y) => x.ts - y.ts)) console.log(`  ${day(a.ts)} ${a.what.padEnd(6)} ${a.label ? `${a.label} [${a.kind}]` : ""}${a.usdc !== undefined ? ` ${a.usdc.toFixed(2)} mUSDC` : ""}${a.fee ? ` fee ${a.fee.toFixed(2)}` : ""} https://solscan.io/tx/${a.sig}?cluster=devnet`);
}
console.log(`\nOwn wallets with activity: ${rows.filter((r) => r.status === "own").length} (listed with --own)`);
process.exit(0);
