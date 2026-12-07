// Traction page data: same counting code as scripts/traction-report.ts (lib/traction-core.ts).
import "server-only";
import { connection, getMarket, listCalls } from "./chain";
import { HOUSE_WALLETS, RESOLVER, USDC_MINT, WEB_FAUCET } from "../config";
import { classify, collectActivity, parseWalletLists, type Bucket, type MarketRef } from "../traction-core";
import snapshot from "../wallet-lists.generated.json" with { type: "json" };

export interface Traction {
  pulledAt: number;
  listsFrom: string;
  real: { outside: Bucket; unknown: Bucket };
  /** Headline: any market (real matches + practice), each wallet once. */
  any: { outside: Bucket; unknown: Bucket };
  own: Bucket;
  /** Practice pick (test market) activity by wallets that are not ours: shown separately, never counted. */
  practice: { outside: Bucket; unknown: Bucket };
  calls: { real: number; settled: number };
}

export async function traction(): Promise<Traction> {
  const base: Record<string, string> = {};
  for (const a of HOUSE_WALLETS) base[a] = "project key";
  const lists = parseWalletLists(snapshot.md, base);
  const calls = await listCalls({ all: true });
  const markets: MarketRef[] = [];
  for (const c of calls) {
    const m = await getMarket(c.group).catch(() => null);
    const practice = /^REHEARSAL|TEST MARKET|^Practice/i.test(c.label);
    markets.push({ call: c.call, group: c.group, legs: m?.legs ?? [], label: c.label, kind: practice ? "practice" : "real" });
  }
  const activity = await collectActivity(connection(), markets, { usdcMint: USDC_MINT.toBase58(), faucet: WEB_FAUCET.toBase58(), creator: RESOLVER.toBase58() });
  const real = classify(activity, lists, "real");
  const all = classify(activity, lists);
  const practice = classify(activity, lists, "practice");
  const realCalls = calls.filter((c) => !/^REHEARSAL|TEST MARKET|^Practice/i.test(c.label));
  return { pulledAt: Math.floor(Date.now() / 1000), listsFrom: snapshot.source, real: { outside: real.outside, unknown: real.unknown }, any: { outside: all.outside, unknown: all.unknown }, own: all.own, practice: { outside: practice.outside, unknown: practice.unknown }, calls: { real: realCalls.length, settled: realCalls.filter((c) => c.result !== "none").length } };
}
