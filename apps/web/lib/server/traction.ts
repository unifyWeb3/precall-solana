// Traction counted from chain (devnet), house wallets separated from external users.
import "server-only";
import { PublicKey } from "@solana/web3.js";
import { connection, getMarket, listCalls, program } from "./chain";
import { HOUSE_WALLETS, RESOLVER, USDC_MINT, WEB_FAUCET } from "../config";

/** pm-AMM swap fee: 2% of the USDC leg, 50% to this protocol DAO, 50% to the market creator (our resolver). */
const PM_AMM_DAO = "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph";

export interface Traction {
  calls: number;
  settled: number;
  unlocks: { total: number; house: number; external: number; externalWallets: number };
  trades: { external: number; externalWallets: number; externalVolumeUsdc: number; externalFeesUsdc: number; house: number; houseVolumeUsdc: number; houseFeesUsdc: number; legsScanned: number; capped: boolean };
  /** Every outside trader, verifiable on Solscan. */
  traders: { wallet: string; trades: number; volumeUsdc: number; feesUsdc: number; first: number; last: number }[];
  faucetWallets: number;
  at: number;
}

export async function traction(): Promise<Traction> {
  const conn = connection();
  const calls = await listCalls();
  const p = program();
  // Unlocks from transaction history (an Unlock account closes once claimed, the history stays):
  // every successful tx on a call account that runs the Unlock instruction, by fee payer.
  const extWallets = new Set<string>();
  let house = 0;
  let external = 0;
  for (const c of calls) {
    const sigs = (await conn.getSignaturesForAddress(new PublicKey(c.call), { limit: 200 }, "confirmed")).filter((s) => !s.err);
    for (let i = 0; i < sigs.length; i += 50) {
      const txs = await conn.getParsedTransactions(sigs.slice(i, i + 50).map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      for (const tx of txs) {
        if (!tx?.meta?.logMessages?.some((l) => l === "Program log: Instruction: Unlock")) continue;
        const payer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
        if (!payer) continue;
        if (HOUSE_WALLETS.has(payer)) house++;
        else {
          external++;
          extWallets.add(payer);
        }
      }
    }
  }

  // pm-AMM trades on our markets: every signed tx touching a leg, by signer; volume = signer's USDC out.
  const byTrader = new Map<string, { wallet: string; trades: number; volumeUsdc: number; feesUsdc: number; first: number; last: number }>();
  let houseTrades = 0;
  let houseVolume = 0;
  let houseFees = 0;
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
          if (!logs.includes("Program log: Instruction: Swap")) continue;
          const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
          if (!signer) continue;
          const usdc = USDC_MINT.toBase58();
          const delta = (owner: string) => {
            const pre = tx.meta!.preTokenBalances?.find((b) => b.owner === owner && b.mint === usdc);
            const post = tx.meta!.postTokenBalances?.find((b) => b.owner === owner && b.mint === usdc);
            return (Number(post?.uiTokenAmount.amount ?? 0) - Number(pre?.uiTokenAmount.amount ?? 0)) / 1e6;
          };
          // Volume = USDC the trader paid in (buy) or took out (sell); fees = what the DAO and creator accounts received.
          const vol = Math.abs(delta(signer));
          const fee = Math.max(0, delta(PM_AMM_DAO)) + (signer === RESOLVER.toBase58() ? 0 : Math.max(0, delta(RESOLVER.toBase58())));
          if (HOUSE_WALLETS.has(signer)) {
            houseTrades++;
            houseVolume += vol;
            houseFees += fee;
            continue;
          }
          const t = byTrader.get(signer) ?? { wallet: signer, trades: 0, volumeUsdc: 0, feesUsdc: 0, first: Infinity, last: 0 };
          t.trades++;
          t.volumeUsdc += vol;
          t.feesUsdc += fee;
          t.first = Math.min(t.first, tx.blockTime ?? 0);
          t.last = Math.max(t.last, tx.blockTime ?? 0);
          byTrader.set(signer, t);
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
  const traders = [...byTrader.values()].sort((x, y) => y.volumeUsdc - x.volumeUsdc);
  return {
    calls: calls.length,
    settled: calls.filter((c) => c.result !== "none").length,
    unlocks: { total: house + external, house, external, externalWallets: extWallets.size },
    trades: {
      external: traders.reduce((a, t) => a + t.trades, 0),
      externalWallets: traders.length,
      externalVolumeUsdc: traders.reduce((a, t) => a + t.volumeUsdc, 0),
      externalFeesUsdc: traders.reduce((a, t) => a + t.feesUsdc, 0),
      house: houseTrades,
      houseVolumeUsdc: houseVolume,
      houseFeesUsdc: houseFees,
      legsScanned,
      capped,
    },
    traders,
    faucetWallets: fw.size,
    at: Math.floor(Date.now() / 1000),
  };
}
