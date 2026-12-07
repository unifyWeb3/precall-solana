import { OUTCOMES, explorerTx } from "@/lib/config";
import { LocalTime } from "./Countdown";
import { Icon } from "./Icon";

const block = (slot: number) => `https://solscan.io/block/${slot}?cluster=devnet`;

/** Practice round: the public rule for pick and result, with the blocks once known. */
export function PracticeRule({ endTs, info }: { endTs: number; info: { pickSlot: number; pickBlock: string; openSig: string; result: { slot: number; block: string; leg: number; sig: string } | null } | null }) {
  return (
    <section aria-labelledby="rule-h" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm">
      <h2 id="rule-h" className="flex items-center gap-2 font-semibold">
        <Icon name="info" className="h-4 w-4 text-muted" /> How this practice round is decided
      </h2>
      <p className="mt-1 text-muted">Random result, not a real match. Both outcomes come from public Solana devnet block hashes, so anyone can check them.</p>
      <dl className="mt-3 space-y-3">
        <div>
          <dt className="font-medium">The pick</dt>
          <dd className="text-muted">
            sha256(hash of block {info ? <a className="num underline" href={block(info.pickSlot)} target="_blank" rel="noreferrer">{info.pickSlot}</a> : "P"} + the secret salt) mod 3. The block was fixed{" "}
            {info ? (
              <a className="underline" href={explorerTx(info.openSig)} target="_blank" rel="noreferrer">
                when the round opened
              </a>
            ) : (
              "when the round opened"
            )}
            ; the salt is published with the pick after unlocks close.
          </dd>
        </div>
        <div>
          <dt className="font-medium">The result</dt>
          <dd className="text-muted">
            The hash of the first devnet block at or after the market end (<LocalTime ts={endTs} />), read as a number, mod 3: 0 Home, 1 Draw, 2 Away. Nobody can know it while trading is open: trading stops before the market end.
          </dd>
          {info?.result && (
            <dd className="mt-1">
              Block{" "}
              <a className="num underline" href={block(info.result.slot)} target="_blank" rel="noreferrer">
                {info.result.slot}
              </a>{" "}
              → <strong>{OUTCOMES[info.result.leg]}</strong>{" "}
              <a className="text-xs underline" href={explorerTx(info.result.sig)} target="_blank" rel="noreferrer">
                resolver memo
              </a>
            </dd>
          )}
        </div>
      </dl>
    </section>
  );
}
