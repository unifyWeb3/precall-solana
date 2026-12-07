// Traction from chain, shared by the Traction page (lib/server/traction.ts) and the auditable report
// (scripts/traction-report.ts). No server-only imports so the script can run it.
//
// Counting rule (user, 2026-12-06): only a "confirmed outside" wallet counts in headline numbers.
// A wallet is "own" if it is listed in research/OWN_WALLETS.md (own, team, agent, test wallets) or is a
// project key; "outside" only if listed there as confirmed outside with evidence; anything else is
// "unknown", which is NOT counted. Faucet-only wallets are counted separately from wallets that
// unlocked or traded.
import { PublicKey, type Connection, type ParsedTransactionWithMeta } from "@solana/web3.js";

export type MarketKind = "real" | "practice";
export interface MarketRef {
  call: string;
  group: string;
  legs: string[];
  label: string;
  kind: MarketKind;
}
export interface Act {
  sig: string;
  ts: number;
  what: "unlock" | "trade" | "claim" | "faucet";
  label?: string;
  kind?: MarketKind;
  usdc?: number;
  fee?: number;
}
export interface WalletActivity {
  wallet: string;
  acts: Act[];
  first: number;
  last: number;
}
export type Status = "own" | "outside" | "unknown";
export interface WalletLists {
  own: Record<string, string>; // address -> label
  outside: Record<string, string>; // address -> evidence
}

/** pm-AMM swap fee: 2% of the USDC leg, 50% to this protocol DAO, 50% to the market creator. */
export const PM_AMM_DAO = "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph";

export const statusOf = (w: string, lists: WalletLists): Status => (lists.own[w] !== undefined ? "own" : lists.outside[w] !== undefined ? "outside" : "unknown");

async function parsed(conn: Connection, address: string, limit = 500): Promise<ParsedTransactionWithMeta[]> {
  const sigs = (await conn.getSignaturesForAddress(new PublicKey(address), { limit }, "confirmed")).filter((s) => !s.err);
  const out: ParsedTransactionWithMeta[] = [];
  for (let i = 0; i < sigs.length; i += 50) {
    const txs = await conn.getParsedTransactions(sigs.slice(i, i + 50).map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    for (const t of txs) if (t?.meta) out.push(t);
  }
  return out;
}
const signer = (tx: ParsedTransactionWithMeta) => tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
const usdcDelta = (tx: ParsedTransactionWithMeta, owner: string, mint: string) => {
  const pre = tx.meta!.preTokenBalances?.find((b) => b.owner === owner && b.mint === mint);
  const post = tx.meta!.postTokenBalances?.find((b) => b.owner === owner && b.mint === mint);
  return (Number(post?.uiTokenAmount.amount ?? 0) - Number(pre?.uiTokenAmount.amount ?? 0)) / 1e6;
};

/** Every unlock, trade and unlocker-signed claim on our calls and markets, plus web-faucet drips, per wallet. */
export async function collectActivity(conn: Connection, markets: MarketRef[], opts: { usdcMint: string; faucet: string; creator: string }): Promise<Map<string, WalletActivity>> {
  const by = new Map<string, WalletActivity>();
  const add = (wallet: string, a: Act) => {
    const w = by.get(wallet) ?? { wallet, acts: [], first: Infinity, last: 0 };
    if (w.acts.some((x) => x.sig === a.sig && x.what === a.what)) return;
    w.acts.push(a);
    w.first = Math.min(w.first, a.ts);
    w.last = Math.max(w.last, a.ts);
    by.set(wallet, w);
  };
  for (const m of markets) {
    for (const tx of await parsed(conn, m.call)) {
      const logs = tx.meta!.logMessages ?? [];
      const s = signer(tx);
      if (!s) continue;
      if (logs.includes("Program log: Instruction: Unlock")) add(s, { sig: tx.transaction.signatures[0]!, ts: tx.blockTime ?? 0, what: "unlock", label: m.label, kind: m.kind });
      if (logs.includes("Program log: Instruction: ClaimUnlocker")) add(s, { sig: tx.transaction.signatures[0]!, ts: tx.blockTime ?? 0, what: "claim", label: m.label, kind: m.kind, usdc: usdcDelta(tx, s, opts.usdcMint) });
    }
    const seen = new Set<string>();
    for (const leg of m.legs) {
      for (const tx of await parsed(conn, leg)) {
        const sig = tx.transaction.signatures[0]!;
        if (seen.has(sig) || !(tx.meta!.logMessages ?? []).includes("Program log: Instruction: Swap")) continue;
        seen.add(sig);
        const s = signer(tx);
        if (!s) continue;
        const fee = Math.max(0, usdcDelta(tx, PM_AMM_DAO, opts.usdcMint)) + (s === opts.creator ? 0 : Math.max(0, usdcDelta(tx, opts.creator, opts.usdcMint)));
        add(s, { sig, ts: tx.blockTime ?? 0, what: "trade", label: m.label, kind: m.kind, usdc: Math.abs(usdcDelta(tx, s, opts.usdcMint)), fee });
      }
    }
  }
  for (const s of await conn.getSignaturesForAddress(new PublicKey(opts.faucet), { limit: 1000 }, "confirmed")) {
    const mm = !s.err && s.memo ? /precall-faucet w=(\w+)/.exec(s.memo) : null;
    if (mm) add(mm[1]!, { sig: s.signature, ts: s.blockTime ?? 0, what: "faucet" });
  }
  return by;
}

export interface Bucket {
  /** Wallets that unlocked or traded. */
  active: WalletActivity[];
  /** Wallets whose only activity is a faucet drip. */
  faucetOnly: WalletActivity[];
  unlocks: number;
  trades: number;
  volumeUsdc: number;
  feesUsdc: number;
}
const bucket = (ws: WalletActivity[]): Bucket => {
  const active = ws.filter((w) => w.acts.some((a) => a.what === "unlock" || a.what === "trade"));
  const acts = active.flatMap((w) => w.acts);
  return {
    active,
    faucetOnly: ws.filter((w) => w.acts.every((a) => a.what === "faucet")),
    unlocks: acts.filter((a) => a.what === "unlock").length,
    trades: acts.filter((a) => a.what === "trade").length,
    volumeUsdc: acts.filter((a) => a.what === "trade").reduce((x, a) => x + (a.usdc ?? 0), 0),
    feesUsdc: acts.filter((a) => a.what === "trade").reduce((x, a) => x + (a.fee ?? 0), 0),
  };
};

/** Three lines, never merged: confirmed outside (headline), unconfirmed (not counted), our own activity. */
export function classify(activity: Map<string, WalletActivity>, lists: WalletLists, kind?: MarketKind): Record<Status, Bucket> {
  const ws = [...activity.values()]
    .map((w) => ({ ...w, acts: kind ? w.acts.filter((a) => a.what === "faucet" || a.kind === kind) : w.acts }))
    .filter((w) => w.acts.length > 0);
  return {
    outside: bucket(ws.filter((w) => statusOf(w.wallet, lists) === "outside")),
    unknown: bucket(ws.filter((w) => statusOf(w.wallet, lists) === "unknown")),
    own: bucket(ws.filter((w) => statusOf(w.wallet, lists) === "own")),
  };
}

/** research/OWN_WALLETS.md -> lists. Rows hold a base58 address; the section heading decides the list. */
export function parseWalletLists(md: string, base: Record<string, string>): WalletLists {
  const lists: WalletLists = { own: { ...base }, outside: {} };
  let section: "own" | "outside" | null = null;
  for (const line of md.split("\n")) {
    if (/^#+\s/.test(line)) section = /confirmed outside/i.test(line) ? "outside" : /^#+\s*own/i.test(line) ? "own" : null;
    if (!section || !line.trim().startsWith("|")) continue;
    const m = /\b([1-9A-HJ-NP-Za-km-z]{32,44})\b/.exec(line);
    if (!m) continue;
    const rest = line.split("|").map((c) => c.trim()).filter((c) => c && !c.includes(m[1]!)).join(" · ");
    lists[section][m[1]!] = rest || section;
  }
  for (const a of Object.keys(lists.own)) delete lists.outside[a]; // own always wins
  return lists;
}

/** Why an unconfirmed wallet looks linked to us, or null. Linked = any of our project keys (other than
 *  the public site faucet) paid it SOL or test USDC in its first transactions, or its site-faucet
 *  requests share a network tag with another wallet (a shared faucet pattern). Conservative on purpose:
 *  a linked wallet is never counted, and "not linked" is still not "confirmed". */
export async function linkage(conn: Connection, wallets: string[], lists: WalletLists, opts: { faucet: string; usdcMint: string }): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  // Faucet network tags from the site faucet's own memos ("precall-faucet[-usdc] w=<wallet> ip=<hmac>").
  const tagOf = new Map<string, Set<string>>();
  const walletsByTag = new Map<string, Set<string>>();
  const fsigs = await conn.getSignaturesForAddress(new PublicKey(opts.faucet), { limit: 1000 }, "confirmed").catch(() => []);
  for (const s of fsigs) {
    const m = s.memo ? /precall-faucet(?:-usdc)? w=(\w+) ip=(\w+)/.exec(s.memo) : null;
    if (!m) continue;
    (tagOf.get(m[1]!) ?? tagOf.set(m[1]!, new Set()).get(m[1]!)!).add(m[2]!);
    (walletsByTag.get(m[2]!) ?? walletsByTag.set(m[2]!, new Set()).get(m[2]!)!).add(m[1]!);
  }
  for (const w of wallets) {
    let why: string | null = null;
    const shared = [...(tagOf.get(w) ?? [])].flatMap((t) => [...(walletsByTag.get(t) ?? [])]).filter((x) => x !== w);
    if (shared.length) why = `shares a faucet network with ${shared.length} other wallet${shared.length === 1 ? "" : "s"}`;
    if (!why) {
      const sigs = (await conn.getSignaturesForAddress(new PublicKey(w), { limit: 1000 }, "confirmed").catch(() => [])).filter((s) => !s.err).reverse().slice(0, 12);
      const txs = sigs.length ? await conn.getParsedTransactions(sigs.map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => []) : [];
      for (const tx of txs) {
        if (!tx?.meta) continue;
        const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
        const payer = keys[0]!;
        if (payer === w || payer === opts.faucet || lists.own[payer] === undefined) continue;
        const i = keys.indexOf(w);
        const sol = i >= 0 ? tx.meta.postBalances[i]! - tx.meta.preBalances[i]! : 0;
        const pre = tx.meta.preTokenBalances?.find((b) => b.owner === w && b.mint === opts.usdcMint);
        const post = tx.meta.postTokenBalances?.find((b) => b.owner === w && b.mint === opts.usdcMint);
        const usdc = Number(post?.uiTokenAmount.amount ?? 0) - Number(pre?.uiTokenAmount.amount ?? 0);
        if (sol > 0 || usdc > 0) {
          why = `funded by our key (${lists.own[payer]})`;
          break;
        }
      }
    }
    out.set(w, why);
  }
  return out;
}
