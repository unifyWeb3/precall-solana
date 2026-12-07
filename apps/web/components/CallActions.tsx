"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AnchorProvider } from "@anchor-lang/core";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import bs58 from "bs58";
import type { CallView } from "@/lib/server/chain";
import { ALL_DESKS, OUTCOMES, PM_AMM_PROGRAM_ID, TREASURY, U, USDC_MINT, deskPda, pickMessage, unlockPda } from "@/lib/config";
import { claimUnlockerIxs, tailIxs, unlockIxs } from "@/lib/tx";
import { edgePts } from "@/lib/score";
import { WITHDRAW_AFTER_LOCK_SECS } from "@/lib/status";
import { cents, payoutIfWrong, usd } from "@/lib/copy";
import { decodeError } from "@/lib/errors";
import { WalletButton } from "./WalletButton";
import { useTestFunds } from "./TestFunds";
import { useToast } from "./Toast";
import { Icon } from "./Icon";
import { DevnetGuide } from "./DevnetGuide";
import { LocalTime } from "./Countdown";
import { isPractice } from "@/lib/labels";
import { Term } from "./Term";

interface Pick {
  outcome: number;
  outcomeName: string;
  model: string | null;
  votes: Record<string, { outcome: string; probability: number; rationale: string } | null> | null;
  skeptic: { counterpoints: { text: string; severity: string }[] } | null;
  gates: { pass: boolean; confidence: number | null; edgePts: number | null } | null;
}
/** SOL the next step needs (measured on a fresh wallet, 2026-12-07: unlock 0.000626, back 0.001514
 *  incl. token-account rent, claim a fee) plus the 0.00089 a wallet must keep to stay rent-exempt. */
const SOL_NEED = { unlock: 0.0031, back: 0.0025, after: 0.0009 };
const ROLE: Record<string, string> = { context: "Context", quant: "Odds", form: "Form", skeptic: "Skeptic", squad: "Squads" };

const btnPrimary = "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-ink px-4 text-sm font-medium text-white disabled:opacity-50";
const btnSecondary = "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] border border-ink px-4 text-sm font-medium disabled:opacity-50";

export function CallActions({ c, legs, prices, marketResolved, winningLeg, marketEnd }: { c: CallView; legs: string[]; prices: [number, number, number] | null; marketResolved: boolean; winningLeg: number | null; marketEnd: number }) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, signMessage } = useWallet();
  const anchorWallet = useAnchorWallet();
  const toast = useToast();
  const funds = useTestFunds();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [usdc, setUsdc] = useState<number | null>(null);
  const [sol, setSol] = useState<number | null>(null);
  const [held, setHeld] = useState<number[] | null>(null); // YES shares held per leg
  const [pick, setPick] = useState<Pick | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState("5");
  const [quote, setQuote] = useState<{ amt: number; shares: number } | null>(null);
  const [claimed, setClaimed] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const pm = useMemo(() => PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, USDC_MINT), [connection]);
  const yesAta = useCallback((leg: string, owner: PublicKey) => getAssociatedTokenAddressSync(pm.yesMint(new PublicKey(leg)), owner), [pm]);

  const refresh = useCallback(async () => {
    if (!publicKey) return;
    const call = new PublicKey(c.call);
    const [u, bal, lamports, yes] = await Promise.all([
      connection.getAccountInfo(unlockPda(call, publicKey)),
      connection.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, publicKey)).catch(() => null),
      connection.getBalance(publicKey).catch(() => null),
      connection.getMultipleAccountsInfo(legs.map((l) => yesAta(l, publicKey))).catch(() => null),
    ]);
    setUnlocked(Boolean(u));
    setUsdc(bal ? Number(bal.value.amount) / U : 0);
    setSol(lamports === null ? null : lamports / 1e9);
    setHeld(yes ? yes.map((a) => (a && a.data.length >= 72 ? Number(Buffer.from(a.data).readBigUInt64LE(64)) / U : 0)) : null);
  }, [publicKey, connection, c.call, legs, yesAta]);
  useEffect(() => {
    void refresh();
    const onFunds = () => void refresh();
    window.addEventListener("precall:funds", onFunds);
    return () => window.removeEventListener("precall:funds", onFunds);
  }, [refresh]);

  const send = async (what: string, ixs: TransactionInstruction[]) => {
    if (!publicKey) throw new Error("Connect a wallet first");
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
    const sig = await sendTransaction(tx, connection);
    const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (res.value.err) throw new Error(`${what} failed on chain: ${JSON.stringify(res.value.err)}`);
    toast({ tone: "ok", text: what, sig });
    return sig;
  };
  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(decodeError(e));
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const call = new PublicKey(c.call);
  const desk = deskPda(ALL_DESKS.find((d) => d.id === c.deskId)!.authority);
  const open = now < c.lockTs;
  const knownPick = pick?.outcome ?? c.revealedOutcome;
  const tradingOpen = !marketResolved && prices !== null && now < c.lockTs + WITHDRAW_AFTER_LOCK_SECS && now < marketEnd;
  const balancesKnown = usdc !== null && sol !== null;
  const solNeed = !unlocked ? SOL_NEED.unlock : held?.some((x) => x > 0) ? SOL_NEED.after : SOL_NEED.back;
  const needsFunds = publicKey !== null && balancesKnown && ((!unlocked && usdc! < c.unlockPrice / U) || sol! < solNeed);
  const ifWrong = payoutIfWrong(c.bond, c.unlockPrice, c.unlockCount + (unlocked ? 0 : 1));

  const showPick = async () => {
    if (!publicKey || !signMessage) throw new Error("This wallet can't sign messages. Try Solflare.");
    const issuedAt = new Date().toISOString();
    const sig = await signMessage(new TextEncoder().encode(pickMessage(c.call, publicKey.toBase58(), issuedAt)));
    const r = await fetch("/api/pick", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call: c.call, wallet: publicKey.toBase58(), issuedAt, signature: bs58.encode(sig) }), cache: "no-store" });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    setPick(j);
  };
  const unlock = () =>
    run("unlock", async () => {
      await send(`Pick unlocked for ${usd(c.unlockPrice)} USDC.`, await unlockIxs(connection, publicKey!, call, desk));
      await showPick();
    });

  // Order ticket: the quote is a simulation of the real trade (nothing is signed or sent). It runs as
  // this wallet when it holds enough test USDC, otherwise as the treasury's public address, which
  // always does: same market, same amount, same result. A price-only estimate would ignore price impact.
  const amt = Number(amount);
  const amtOk = Number.isFinite(amt) && amt >= 1 && amt <= 1000;
  const pickPrice = knownPick !== null && knownPick !== undefined && prices ? prices[knownPick]! : null;
  useEffect(() => {
    setQuote(null);
    if (!tradingOpen || knownPick === null || knownPick === undefined || !legs[knownPick] || !amtOk) return;
    let stop = false;
    const t = setTimeout(async () => {
      try {
        const as = publicKey && usdc !== null && usdc >= amt ? publicKey : TREASURY;
        const leg = legs[knownPick]!;
        const ata = yesAta(leg, as);
        const preInfo = await connection.getAccountInfo(ata);
        const pre = preInfo && preInfo.data.length >= 72 ? Number(Buffer.from(preInfo.data).readBigUInt64LE(64)) / U : 0;
        const ixs = await tailIxs(connection, as, new PublicKey(leg), Math.round(amt * U));
        const { blockhash } = await connection.getLatestBlockhash("confirmed");
        const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: as, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
        const sim = await connection.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [ata.toBase58()] } });
        const acc = sim.value.accounts?.[0];
        if (stop || sim.value.err || !acc) return;
        const post = Number(Buffer.from(acc.data[0], "base64").readBigUInt64LE(64)) / U;
        setQuote({ amt, shares: post - pre });
      } catch {
        /* no quote: the ticket shows a dash */
      }
    }, 400);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [publicKey, tradingOpen, knownPick, legs, amt, amtOk, usdc, connection, yesAta]);
  const shares = quote && quote.amt === amt ? quote.shares : null;
  const back = () =>
    run("back", async () => {
      if (knownPick === null || knownPick === undefined) throw new Error("Unlock to see the pick first.");
      if (!amtOk) throw new Error("Enter an amount between 1 and 1000 USDC.");
      if (usdc !== null && usdc < amt) throw new Error("Not enough test USDC in this wallet. Use Get test funds.");
      await send(`Backed ${OUTCOMES[knownPick]} with ${amt} USDC.`, await tailIxs(connection, publicKey!, new PublicKey(legs[knownPick]!), Math.round(amt * U)));
    });

  const claim = () =>
    run("claim", async () => {
      await send(c.result === "win" ? "Unlock closed (the pick was right; nothing owed)." : c.result === "void" ? "Refund claimed." : "Payout claimed.", await claimUnlockerIxs(connection, publicKey!, call));
      setClaimed(true);
    });
  const collect = () =>
    run("collect", async () => {
      const client = PmAmmClient.fromProvider(new AnchorProvider(connection, anchorWallet!, { commitment: "confirmed" }), PM_AMM_PROGRAM_ID, USDC_MINT);
      const { legsClaimed } = await client.flows.claimAllGroupWinnings({ legMarkets: legs.map((l) => new PublicKey(l)) });
      toast({ tone: legsClaimed ? "ok" : "info", text: legsClaimed ? "Market winnings collected. See your wallet history for the transaction." : "No market winnings to collect for this wallet." });
    });

  // Steps: done / current / todo / closed
  const steps = [
    { k: "connect", label: "Connect", done: Boolean(publicKey) },
    { k: "funds", label: "Get funds", done: Boolean(publicKey) && balancesKnown && !needsFunds },
    { k: "unlock", label: "Unlock", done: Boolean(unlocked) },
    { k: "back", label: "Back the pick", done: knownPick !== null && knownPick !== undefined && (held?.[knownPick] ?? 0) > 0 },
  ];
  const current = steps.findIndex((s) => !s.done);
  const settled = c.result !== "none";
  const winHeld = marketResolved && winningLeg !== null && winningLeg !== 255 ? (held?.[winningLeg] ?? 0) : 0;

  return (
    <section aria-labelledby="act-h" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-5">
      <h2 id="act-h" className="text-base font-semibold">{settled ? "After the match" : open ? "Get this pick" : "Kicked off"}</h2>

      {!settled && open && (
        <ol aria-label="Steps" className="mt-3 grid grid-cols-4 gap-1">
          {steps.map((s, i) => {
            const state = s.done ? "done" : i === current ? "current" : "todo";
            return (
              <li key={s.k} aria-current={state === "current" ? "step" : undefined} className="flex flex-col items-start gap-1">
                <span className={`h-1 w-full rounded-full ${state === "done" ? "bg-pitch" : state === "current" ? "bg-ink" : "bg-line"}`} />
                <span className={`flex items-center gap-1 text-[11px] leading-tight sm:text-xs ${state === "todo" ? "text-muted" : "text-ink"}`}>
                  {state === "done" && <Icon name="check" className="h-3 w-3 text-pitch" />}
                  {s.label}
                  <span className="sr-only">{state === "done" ? " (done)" : state === "current" ? " (next)" : ""}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {publicKey && balancesKnown && (
        <p className="num mt-3 flex flex-wrap gap-x-3 text-xs text-muted">
          <span>{usd((usdc ?? 0) * U)} test USDC</span>
          <span>{(sol ?? 0).toFixed(3)} SOL</span>
          {unlocked && <span className="text-pitch">Unlocked</span>}
        </p>
      )}

      <div className="mt-4 space-y-3">
        {/* 1. Connect */}
        {!publicKey && !settled && (
          <>
            <p className="text-sm text-muted">Use Solflare (or any Solana wallet) on Devnet. Test money only.</p>
            <div className="[&_button]:w-full [&>div]:w-full">
              <WalletButton />
            </div>
            <DevnetGuide />
          </>
        )}

        {/* 2. Funds */}
        {publicKey && open && needsFunds && !unlocked && (
          <>
            <p className="text-sm text-muted">Free test funds: 1000 test USDC and a little devnet SOL for fees. One tap.</p>
            <button onClick={() => void funds.run()} disabled={funds.busy} className={btnPrimary}>
              <Icon name="coins" />
              {funds.busy ? "Sending test funds…" : "Get test funds"}
            </button>
          </>
        )}

        {/* 3. Unlock */}
        {publicKey && open && !needsFunds && unlocked === false && (
          <>
            <button onClick={unlock} disabled={!!busy || !balancesKnown} className={btnPrimary}>
              <Icon name="unlock" />
              {busy === "unlock" ? "Confirm in your wallet…" : `Unlock pick · ${usd(c.unlockPrice)} USDC`}
            </button>
            <p className="text-xs text-muted">
              If the pick is wrong you get <strong className="num text-ink">{usd(ifWrong.total)} USDC</strong> back from the <Term k="stake">analyst&apos;s stake</Term>.
            </p>
          </>
        )}

        {/* The pick */}
        {knownPick !== null && knownPick !== undefined ? (
          <div className="rounded-[var(--radius-control)] border border-line bg-paper p-3">
            <p className="text-xs text-muted">The pick</p>
            <p className="mt-0.5 text-xl font-semibold">{OUTCOMES[knownPick]}</p>
            <p className="num mt-1 text-sm">
              Analyst {(c.confidenceBps / 100).toFixed(0)}% · market {c.line ? `${Math.round(c.line[knownPick]! * 100)}¢` : "–"} at publish
              {edgePts(c.confidenceBps, c.line, knownPick) !== null && (
                <>
                  {" "}
                  · <Term k="edge">edge</Term> <strong>{(edgePts(c.confidenceBps, c.line, knownPick)! >= 0 ? "+" : "") + edgePts(c.confidenceBps, c.line, knownPick)!.toFixed(1)} pts</strong>
                </>
              )}
            </p>
            {pick?.votes && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-muted">Why this pick</summary>
                <ul className="mt-2 space-y-2">
                  {Object.entries(pick.votes).map(([role, v]) => (
                    <li key={role}>
                      <span className="font-medium">{ROLE[role] ?? role}</span>: {v ? `${v.outcome} (${Math.round(v.probability * 100)}%). ${v.rationale}` : "no view"}
                    </li>
                  ))}
                  {pick.skeptic?.counterpoints?.length ? <li className="text-muted">Against: {pick.skeptic.counterpoints.map((x) => x.text).join(" · ")}</li> : null}
                </ul>
              </details>
            )}
          </div>
        ) : unlocked ? (
          <button onClick={() => run("show", showPick)} disabled={!!busy} className={btnSecondary}>
            {busy === "show" ? "Check your wallet…" : "Show my pick (free signature)"}
          </button>
        ) : (
          !open && <p className="text-sm text-muted">Unlocks closed at kickoff. The pick is revealed to everyone about 15 minutes after kickoff.</p>
        )}

        {/* 4. Back the pick: order ticket */}
        {knownPick !== null && knownPick !== undefined && tradingOpen && publicKey && (
          <div className="space-y-3 border-t border-line pt-3">
            <div className="flex items-baseline justify-between">
              <h3 className="text-sm font-medium">
                <Term k="back" />
              </h3>
              <span className="num text-sm text-muted">
                {OUTCOMES[knownPick]} at {pickPrice !== null ? cents(pickPrice) : "–"}
              </span>
            </div>
            <div>
              <label htmlFor="amt" className="text-xs text-muted">
                Amount (test USDC)
              </label>
              <div className="mt-1 flex gap-2">
                {[1, 5, 10].map((v) => (
                  <button key={v} type="button" onClick={() => setAmount(String(v))} aria-pressed={amount === String(v)} className={`num min-h-10 flex-1 rounded-[var(--radius-control)] border text-sm ${amount === String(v) ? "border-ink bg-ink text-white" : "border-line bg-surface"}`}>
                    {v}
                  </button>
                ))}
                <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} className="num min-h-10 w-20 rounded-[var(--radius-control)] border border-line bg-surface px-2 text-right text-sm" aria-describedby="amt-help" />
              </div>
              <p id="amt-help" className="sr-only">
                Between 1 and 1000 test USDC
              </p>
            </div>
            <dl className="figures space-y-1 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">You pay</dt>
                <dd>{amtOk ? `${amt} USDC` : "–"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Shares</dt>
                <dd>{amtOk && shares !== null ? shares.toFixed(2) : amtOk ? "…" : "–"}</dd>
              </div>
              <div className="flex justify-between text-base font-semibold">
                <dt>If {OUTCOMES[knownPick]} wins</dt>
                <dd className="text-pitch">{amtOk && shares !== null ? `${shares.toFixed(2)} USDC` : "–"}</dd>
              </div>
              <div className="flex justify-between text-xs text-muted">
                <dt>If not</dt>
                <dd>0 USDC</dd>
              </div>
            </dl>
            <p className="text-xs text-muted">Quoted by simulating this exact trade on the market, including price impact and the 2% market fee. Average price {amtOk && shares ? `${Math.round((amt / shares) * 100)}¢` : "–"} a share.</p>
            <button onClick={back} disabled={!!busy || !amtOk} className={btnPrimary}>
              {busy === "back" ? "Confirm in your wallet…" : `Back ${OUTCOMES[knownPick]} for ${amtOk ? amt : "–"} USDC`}
            </button>
            {(held?.[knownPick] ?? 0) > 0 && <p className="num text-xs text-pitch">You hold {held![knownPick]!.toFixed(2)} {OUTCOMES[knownPick]} shares.</p>}
          </div>
        )}
        {knownPick !== null && knownPick !== undefined && !tradingOpen && !settled && <p className="text-sm text-muted">Trading closed 15 minutes after kickoff, when the market&apos;s liquidity is withdrawn.</p>}

        {/* After settlement */}
        {settled && publicKey && unlocked && !claimed && (
          <>
            <p className="text-sm">{c.result === "win" ? "The pick was right: nothing is owed to unlockers. Closing your unlock returns its small account deposit." : c.result === "void" ? "The match wasn't played: your unlock is refunded in full." : "The pick was wrong: your unlock comes back plus a share of the analyst's stake."}</p>
            <button onClick={claim} disabled={!!busy} className={btnPrimary}>
              {busy === "claim" ? "Confirm in your wallet…" : c.result === "win" ? "Close my unlock" : "Claim my payout"}
            </button>
          </>
        )}
        {settled && publicKey && (unlocked === false || claimed) && <p className="text-sm text-muted">{claimed ? "Claimed. " : ""}Nothing left to claim from this pick for this wallet.</p>}
        {settled && !publicKey && <p className="text-sm text-muted">Connect the wallet you unlocked with to claim. Unclaimed payouts are sent automatically about 24 hours after settlement.</p>}
        {settled && !publicKey && (
          <div className="[&_button]:w-full [&>div]:w-full">
            <WalletButton />
          </div>
        )}
        {marketResolved && publicKey && winHeld > 0 && (
          <button onClick={collect} disabled={!!busy || !anchorWallet} className={btnSecondary}>
            {busy === "collect" ? "Confirm in your wallet…" : `Collect market winnings (${winHeld.toFixed(2)} USDC)`}
          </button>
        )}
      </div>

      {err && (
        <p role="alert" className="mt-4 flex gap-2 rounded-[var(--radius-control)] border border-loss/40 bg-loss-soft p-3 text-sm text-loss">
          <Icon name="x" className="mt-0.5 h-4 w-4" />
          {err}
        </p>
      )}

      {isPractice(c.label) && (
        <p className="mt-4 flex gap-2 border-t border-line pt-3 text-xs text-muted">
          <Icon name="info" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Claiming the practice result needs our worker; it runs on a laptop, so it can take a few minutes. The practice result is recorded after trading on this pick ends (<LocalTime ts={marketEnd} />).
          </span>
        </p>
      )}
    </section>
  );
}
