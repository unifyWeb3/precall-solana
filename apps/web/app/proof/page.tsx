import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";
import { DESKS, HEARTBEAT_KEY, PRACTICE_DESK, PRECALL_PROGRAM_ID, RESOLVER, TREASURY, WEB_FAUCET, explorerAccount, explorerTx } from "@/lib/config";
import { LAZIO, LAZIO_INCIDENT, UPGRADE_AUTHORITY, VAULT } from "@/lib/proof";

export const revalidate = 300;
export const metadata = { title: "Proof: Precall" };

const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const A = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a className="underline" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

export default async function Proof() {
  const read = Math.floor(Date.now() / 1000);
  const vault = await connection()
    .getTokenAccountBalance(new PublicKey(VAULT), "confirmed")
    .then((b) => b.value.uiAmountString)
    .catch(() => null);
  const wallets: [string, string, string][] = [
    ["Precall program", PRECALL_PROGRAM_ID.toBase58(), "Upgradeable by the key below today"],
    ["Upgrade authority (our key)", UPGRADE_AUTHORITY, "Can deploy new program code; multisig or revoke planned before mainnet"],
    ["Forfeited-stake vault", VAULT, "Losing stakes land here; no instruction in the current program can withdraw it"],
    ["Treasury", TREASURY.toBase58(), "Seeds and withdraws market liquidity"],
    ...DESKS.map((d) => [`Analyst: ${d.name}`, d.authority.toBase58(), "Signs its own picks and stakes"] as [string, string, string]),
    ["Practice analyst", PRACTICE_DESK.authority.toBase58(), "Practice rounds only"],
    ["Resolver", RESOLVER.toBase58(), "Records results when 2 of 3 sources agree; can't own an analyst"],
    ["Worker heartbeat", HEARTBEAT_KEY.toBase58(), "Public memo every 10 minutes"],
    ["Site faucet", WEB_FAUCET.toBase58(), "Devnet SOL and test USDC for testers"],
  ];
  return (
    <div className="max-w-3xl space-y-10">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Proof</h1>
        <p className="mt-2 text-muted">
          What happened, with the transactions. Solana devnet, test USDC only. Read at <span className="num">{new Date(read * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</span>.
        </p>
      </header>

      <section aria-labelledby="incident-h" className="rounded-[var(--radius-card)] border-2 border-stake/60 bg-surface p-5">
        <h2 id="incident-h" className="text-xl font-semibold">
          Our worker was asleep, and trading stayed open during a match
        </h2>
        <p className="mt-2 text-sm">
          Trading on {LAZIO.label} should have closed at {LAZIO_INCIDENT.dueUtc} UTC, 15 minutes after kickoff. Our worker runs on one laptop, which was asleep; it closed trading at {LAZIO_INCIDENT.closedUtc} UTC, {LAZIO_INCIDENT.minutesLate} minutes late (
          <A href={explorerTx(LAZIO_INCIDENT.withdraws[0]!)}>withdraw</A>).
        </p>
        <p className="mt-2 text-sm">
          In that window a wallet that isn&apos;t ours (<A href={explorerAccount(LAZIO_INCIDENT.wallet)}>{short(LAZIO_INCIDENT.wallet)}</A>) bought each outcome during the match:{" "}
          {LAZIO_INCIDENT.swaps.map(([t, s], i) => (
            <span key={s}>
              {i > 0 && ", "}
              <A href={explorerTx(s)}>{t}</A>
            </span>
          ))}
          . It traded against our test liquidity; no real money was involved. The worker still runs on a laptop, and its on-chain heartbeat is on{" "}
          <Link className="underline" href="/status">
            the status page
          </Link>
          . A hosted worker is planned, not built.
        </p>
      </section>

      <section aria-labelledby="loss-h">
        <h2 id="loss-h" className="text-xl font-semibold">
          A wrong pick, paid back
        </h2>
        <p className="mt-1 text-sm text-muted">
          {LAZIO.label}. The analyst picked Lazio; it ended 2-2. {LAZIO.unlockers} wallets had unlocked: {LAZIO.paidOutUsdc} USDC went back to them and {LAZIO.forfeitedUsdc} USDC of the stake went to the forfeited-stake vault.
        </p>
        <ol className="mt-3 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface text-sm">
          {LAZIO.steps.map(([what, sig]) => (
            <li key={sig} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
              <span>{what}</span>
              <A href={explorerTx(sig)}>
                <span className="num">{short(sig)}</span>
              </A>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-sm">
          <Link className="underline" href={`/call/${LAZIO.call}`} prefetch={false}>
            Open the pick
          </Link>
        </p>
      </section>

      <section aria-labelledby="tr-h">
        <h2 id="tr-h" className="text-xl font-semibold">
          Transparency
        </h2>
        <p className="mt-1 text-sm text-muted">
          Every wallet we control that touches money, on Solscan. The forfeited-stake vault holds <span className="figure">{vault ?? "…"}</span> test USDC now.
        </p>
        <ul className="mt-3 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface text-sm">
          {wallets.map(([k, v, note]) => (
            <li key={k} className="p-3">
              <span className="font-medium">{k}</span>{" "}
              <A href={explorerAccount(v)}>
                <span className="num break-all text-xs">{v}</span>
              </A>
              <span className="block text-xs text-muted">{note}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
