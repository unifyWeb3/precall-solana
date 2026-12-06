// Traction counted from chain (devnet), house wallets separated from external users.
import "server-only";
import { PublicKey } from "@solana/web3.js";
import { connection, getMarket, listCalls, program } from "./chain";
import { HOUSE_WALLETS, USDC_MINT, WEB_FAUCET } from "../config";

export interface Traction {
  calls: number;
  settled: number;
  unlocks: { total: number; house: number; external: number; externalWallets: number };
  trades: { external: number; externalWallets: number; externalVolumeUsdc: number; house: number; legsScanned: number; capped: boolean };
  faucetWallets: number;
  at: number;
}

export async function traction(): Promise<Traction> {
  const conn = connection();
  const calls = await listCalls();
  const p = program();
  // Unlocks on open calls (Unlock accounts) + records' counts for closed calls (no wallet detail).
  const extWallets = new Set<string>();
  let house = 0;
  let external = 0;
  for (const c of calls.filter((x) => !x.closed)) {
    const us = await p.account.unlock.all([{ memcmp: { offset: 8, bytes: c.call } }]);
    for (const u of us) {
      const b = u.account.beneficiary.toBase58();
      if (HOUSE_WALLETS.has(b)) house++;
      else {
        external++;
        extWallets.add(b);
      }
    }
  }
  const closedUnlocks = calls.filter((x) => x.closed).reduce((a, c) => a + c.unlockCount, 0);

  // pm-AMM trades on our markets: every signed tx touching a leg, by signer; volume = signer's USDC out.
  const traders = new Set<string>();
  let extTrades = 0;
  let houseTrades = 0;
  let volume = 0;
  let legsScanned = 0;
  let capped = false;
  const seen = new Set<string>();
  for (const g of [...new Set(calls.map((c) => c.group))]) {
    const m = await getMarket(g).catch(() => null);
    for (const leg of m?.legs ?? []) {
      legsScanned++;
      const sigs = await conn.getSignaturesForAddress(new PublicKey(leg), { limit: 200 }, "confirmed");
      if (sigs.length === 200) capped = true;
      const fresh = sigs.filter((s) => !s.err && !seen.has(s.signature));
      fresh.forEach((s) => seen.add(s.signature));
      for (let i = 0; i < fresh.length; i += 50) {
        const txs = await conn.getParsedTransactions(fresh.slice(i, i + 50).map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        for (const tx of txs) {
          if (!tx?.meta) continue;
          const logs = tx.meta.logMessages ?? [];
          if (!logs.some((l) => /Instruction: Swap/i.test(l))) continue;
          const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
          if (!signer) continue;
          if (HOUSE_WALLETS.has(signer)) {
            houseTrades++;
            continue;
          }
          extTrades++;
          traders.add(signer);
          const pre = tx.meta.preTokenBalances?.find((b) => b.owner === signer && b.mint === USDC_MINT.toBase58());
          const post = tx.meta.postTokenBalances?.find((b) => b.owner === signer && b.mint === USDC_MINT.toBase58());
          const d = Number(pre?.uiTokenAmount.amount ?? 0) - Number(post?.uiTokenAmount.amount ?? 0);
          if (d > 0) volume += d;
        }
      }
    }
  }

  // Faucet users: wallets named in drip memos (recent 1000 signatures).
  const fw = new Set<string>();
  for (const s of await conn.getSignaturesForAddress(WEB_FAUCET, { limit: 1000 }, "confirmed")) {
    const m = s.memo && /precall-faucet w=(\w+)/.exec(s.memo);
    if (m && !HOUSE_WALLETS.has(m[1]!)) fw.add(m[1]!);
  }
  return {
    calls: calls.length,
    settled: calls.filter((c) => c.result !== "none").length,
    unlocks: { total: house + external + closedUnlocks, house, external, externalWallets: extWallets.size },
    trades: { external: extTrades, externalWallets: traders.size, externalVolumeUsdc: volume / 1e6, house: houseTrades, legsScanned, capped },
    faucetWallets: fw.size,
    at: Math.floor(Date.now() / 1000),
  };
}
