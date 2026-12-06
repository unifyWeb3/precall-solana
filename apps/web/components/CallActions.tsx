"use client";
import { useCallback, useEffect, useState } from "react";
import { AnchorProvider, Program } from "@anchor-lang/core";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ComputeBudgetProgram, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import bs58 from "bs58";
import idl from "@precall/sdk/idl/precall.json";
import type { CallView } from "@/lib/server/chain";
import { DESKS, OUTCOMES, PM_AMM_PROGRAM_ID, RESOLVER, U, USDC_MINT, configPda, deskPda, explorerTx, pickMessage, unlockPda, vaultPda } from "@/lib/config";
import { edgePts } from "@/lib/score";
import { WITHDRAW_AFTER_LOCK_SECS } from "@/lib/status";

interface Pick {
  outcome: number;
  outcomeName: string;
  model: string | null;
  votes: Record<string, { outcome: string; probability: number; rationale: string } | null> | null;
  skeptic: { counterpoints: { text: string; severity: string }[] } | null;
  gates: { pass: boolean; confidence: number | null; edgePts: number | null } | null;
  fairPrice: { probs?: number[] } | null;
}
type Tx = { what: string; sig: string };

export function CallActions({ c, legs, marketResolved, marketEnd }: { c: CallView; legs: string[]; marketResolved: boolean; marketEnd: number }) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, signMessage } = useWallet();
  const anchorWallet = useAnchorWallet();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [usdc, setUsdc] = useState<number | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [txs, setTxs] = useState<Tx[]>([]);
  const [amount, setAmount] = useState("5");

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const refresh = useCallback(async () => {
    if (!publicKey) return;
    const call = new PublicKey(c.call);
    const [u, bal] = await Promise.all([connection.getAccountInfo(unlockPda(call, publicKey)), connection.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, publicKey)).catch(() => null)]);
    setUnlocked(Boolean(u));
    setUsdc(bal ? Number(bal.value.amount) / U : 0);
  }, [publicKey, connection, c.call]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const send = async (what: string, ixs: TransactionInstruction[]) => {
    if (!publicKey) throw new Error("Connect a wallet first");
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
    const sig = await sendTransaction(tx, connection);
    setTxs((t) => [{ what: `${what} (sent)`, sig }, ...t]);
    const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (res.value.err) throw new Error(`${what} failed on chain: ${JSON.stringify(res.value.err)}`);
    setTxs((t) => t.map((x) => (x.sig === sig ? { what, sig } : x)));
    return sig;
  };
  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      const m = (e as Error).message ?? String(e);
      setErr(/insufficient|0x1\b|lamports/i.test(m) ? `${m}. Press "Get test funds" first.` : m);
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const program = () => new Program(idl as never, new AnchorProvider(connection, anchorWallet!, { commitment: "confirmed" }));
  const call = new PublicKey(c.call);
  const desk = deskPda(DESKS.find((d) => d.id === c.deskId)!.authority);

  const unlock = () =>
    run("Unlocking", async () => {
      const ix = await (program().methods as never as { unlock: () => { accountsPartial: (a: object) => { instruction: () => Promise<TransactionInstruction> } } })
        .unlock()
        .accountsPartial({ payer: publicKey!, beneficiary: publicKey!, config: configPda(), desk, call, unlock: unlockPda(call, publicKey!), vault: vaultPda(call), usdcMint: USDC_MINT, payerToken: getAssociatedTokenAddressSync(USDC_MINT, publicKey!) })
        .instruction();
      await send(`Unlock (${c.unlockPrice / U} USDC)`, [ix]);
      await showPick();
    });

  const showPick = async () => {
    if (!publicKey || !signMessage) throw new Error("This wallet cannot sign messages; try Solflare");
    const issuedAt = new Date().toISOString();
    const sig = await signMessage(new TextEncoder().encode(pickMessage(c.call, publicKey.toBase58(), issuedAt)));
    const r = await fetch("/api/pick", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call: c.call, wallet: publicKey.toBase58(), issuedAt, signature: bs58.encode(sig) }), cache: "no-store" });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    setPick(j);
  };

  const knownPick = pick?.outcome ?? c.revealedOutcome;
  const tradingOpen = !marketResolved && now < c.lockTs + WITHDRAW_AFTER_LOCK_SECS && now < marketEnd;
  const tail = () =>
    run("Tailing", async () => {
      if (knownPick === null || knownPick === undefined) throw new Error("Unlock to see the pick first");
      const amt = Math.round(Number(amount) * U);
      if (!(amt >= U)) throw new Error("Enter at least 1 USDC");
      const pm = PmAmmClient.fromProvider(new AnchorProvider(connection, anchorWallet!, { commitment: "confirmed" }), PM_AMM_PROGRAM_ID, USDC_MINT);
      const leg = new PublicKey(legs[knownPick]!);
      const ixs = [
        ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
        ...[pm.yesMint(leg), pm.noMint(leg)].map((m) => createAssociatedTokenAccountIdempotentInstruction(publicKey!, getAssociatedTokenAddressSync(m, publicKey!), publicKey!, m)),
        await pm.ix.swap({ signer: publicKey!, market: leg, direction: "usdcToYes", amountIn: amt, minOutput: 0, creatorAuthority: RESOLVER }),
      ];
      await send(`Tail: buy ${OUTCOMES[knownPick]} for ${amt / U} USDC on pm-AMM`, ixs);
    });

  const claimRefund = () =>
    run("Claiming", async () => {
      const dest = getAssociatedTokenAddressSync(USDC_MINT, publicKey!);
      const ix = await (program().methods as never as { claimUnlocker: () => { accountsPartial: (a: object) => { instruction: () => Promise<TransactionInstruction> } } })
        .claimUnlocker()
        .accountsPartial({ config: configPda(), call, unlock: unlockPda(call, publicKey!), rentReceiver: publicKey!, vault: vaultPda(call), usdcMint: USDC_MINT, destination: dest })
        .instruction();
      await send(c.result === "win" ? "Close unlock (call won: nothing owed)" : "Claim bond payout + unlock refund", [ix]);
    });

  const claimWinnings = () =>
    run("Claiming winnings", async () => {
      const pm = PmAmmClient.fromProvider(new AnchorProvider(connection, anchorWallet!, { commitment: "confirmed" }), PM_AMM_PROGRAM_ID, USDC_MINT);
      await (pm.flows as unknown as { claimAllGroupWinnings: (a: { legMarkets: PublicKey[] }) => Promise<unknown> }).claimAllGroupWinnings({ legMarkets: legs.map((l) => new PublicKey(l)) });
      setTxs((t) => [{ what: "Claim pm-AMM winnings (see wallet history)", sig: "" }, ...t]);
    });

  const open = now < c.lockTs;
  const edge = edgePts(c.confidenceBps, c.line, knownPick ?? null);

  return (
    <section aria-labelledby="act-h" className="rounded-lg border border-line bg-card p-4">
      <h2 id="act-h" className="text-lg font-semibold">Your move</h2>
      {!publicKey && <p className="mt-2 text-sm text-muted">Connect Solflare (Devnet), then press Get test funds at the top. Unlocking costs {c.unlockPrice / U} USDC.</p>}
      {publicKey && (
        <p className="num mt-1 text-sm text-muted">
          Wallet balance: {usdc === null ? "–" : `${usdc.toLocaleString("en-US", { maximumFractionDigits: 2 })} test USDC`} · {unlocked ? "you unlocked this call" : "not unlocked"}
        </p>
      )}

      <ol className="mt-4 space-y-4">
        <li>
          <h3 className="font-medium">1. Unlock</h3>
          {open ? (
            unlocked ? (
              <p className="text-sm text-win">✓ Unlocked. If this call loses, the bond pays you back: your 1 USDC plus up to 1 USDC more.</p>
            ) : (
              <button disabled={!publicKey || !!busy} onClick={unlock} className="mt-1 rounded-md bg-pitch px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {busy === "Unlocking" ? "Unlocking…" : `Unlock for ${c.unlockPrice / U} USDC`}
              </button>
            )
          ) : (
            <p className="text-sm text-muted">Unlocks closed at kickoff.</p>
          )}
        </li>

        <li>
          <h3 className="font-medium">2. The pick</h3>
          {knownPick !== null && knownPick !== undefined ? (
            <div className="mt-1 space-y-2 text-sm">
              <p className="text-base">
                <strong>{OUTCOMES[knownPick]}</strong> · desk confidence <span className="num">{(c.confidenceBps / 100).toFixed(0)}%</span>
                {c.line && (
                  <>
                    {" "}
                    vs market <span className="num">{(c.line[knownPick]! * 100).toFixed(1)}%</span> at publish ={" "}
                    <strong className="num">{edge! >= 0 ? "+" : ""}{edge!.toFixed(1)} pts edge</strong>
                  </>
                )}
              </p>
              {pick?.votes && (
                <ul className="space-y-1">
                  {Object.entries(pick.votes).map(([role, v]) => (
                    <li key={role}>
                      <span className="font-medium capitalize">{role}</span>: {v ? `${v.outcome} (${Math.round(v.probability * 100)}%). ${v.rationale}` : "no vote"}
                    </li>
                  ))}
                </ul>
              )}
              {pick?.skeptic?.counterpoints?.length ? (
                <p className="text-muted">Skeptic: {pick.skeptic.counterpoints.map((x) => `${x.text} (${x.severity})`).join(" · ")}</p>
              ) : null}
              {pick?.model && <p className="text-xs text-muted">Council model {pick.model}. The reasoning&apos;s sha256 is committed on chain before kickoff.</p>}
            </div>
          ) : unlocked ? (
            <button disabled={!!busy} onClick={() => run("Loading pick", showPick)} className="mt-1 rounded-md border border-pitch px-4 py-2 text-sm font-medium text-pitch disabled:opacity-50">
              {busy === "Loading pick" ? "Check your wallet…" : "Show my pick (sign a free message)"}
            </button>
          ) : (
            <p className="text-sm text-muted">{open ? "Hidden until you unlock." : "Hidden until the desk reveals it (about 15 minutes after kickoff)."}</p>
          )}
        </li>

        <li>
          <h3 className="font-medium">3. Tail it on pm-AMM</h3>
          {tradingOpen && knownPick !== null && knownPick !== undefined ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="amt">Buy {OUTCOMES[knownPick]} with</label>
              <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="num w-20 rounded-md border border-line px-2 py-1.5" />
              <span>test USDC</span>
              <button disabled={!!busy} onClick={tail} className="rounded-md bg-pitch px-4 py-2 font-medium text-white disabled:opacity-50">
                {busy === "Tailing" ? "Buying…" : "Tail the call"}
              </button>
              <span className="text-xs text-muted">Market order, no slippage limit (devnet).</span>
            </div>
          ) : (
            <p className="text-sm text-muted">{!tradingOpen ? "Trading closed (liquidity is withdrawn 15 minutes after kickoff)." : "Unlock to see which side to buy."}</p>
          )}
        </li>

        <li>
          <h3 className="font-medium">4. Claim</h3>
          {c.result !== "none" && unlocked ? (
            <button disabled={!!busy} onClick={claimRefund} className="mt-1 rounded-md bg-pitch px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {c.result === "win" ? "Close my unlock" : "Claim my payout"}
            </button>
          ) : (
            <p className="text-sm text-muted">{c.result === "none" ? "After the match settles: a Loss or No reveal pays unlockers from the bond; a Void refunds everyone." : "Nothing to claim from Precall for this wallet."}</p>
          )}
          {marketResolved && (
            <button disabled={!!busy} onClick={claimWinnings} className="ml-2 mt-1 rounded-md border border-pitch px-4 py-2 text-sm font-medium text-pitch disabled:opacity-50">
              Claim pm-AMM winnings
            </button>
          )}
        </li>
      </ol>

      {err && (
        <p role="alert" className="mt-4 rounded-md border border-loss bg-[#f8e9e7] p-2 text-sm text-loss">
          {err}
        </p>
      )}
      {txs.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-medium">Your transactions</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {txs.map((t, i) => (
              <li key={`${t.sig}-${i}`}>
                {t.what}{" "}
                {t.sig && (
                  <a className="num underline" href={explorerTx(t.sig)} target="_blank" rel="noreferrer">
                    {t.sig.slice(0, 10)}…
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
