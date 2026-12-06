// Wallet and program errors in plain words, with what to do next. Program codes come from the IDL.
import idl from "@precall/sdk/idl/precall.json" with { type: "json" };

const PROGRAM: Record<number, string> = Object.fromEntries((idl as { errors: { code: number; msg: string }[] }).errors.map((e) => [e.code, e.msg]));
/** Friendlier words for the errors a visitor can actually hit. */
const FRIENDLY: Record<number, string> = {
  6000: "Unlocks are paused right now. Try again later.",
  6014: "Kickoff has passed, so this pick can no longer be unlocked.",
  6029: "You already claimed this.",
  6028: "Nothing to claim for this result.",
  6027: "This match isn't settled yet. Claims open once it is.",
};

export function decodeError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/user rejected|rejected the request|declined|cancel/i.test(m)) return "You cancelled the request in your wallet. Nothing was sent.";
  if (/insufficient lamports|insufficient funds for fee|Attempt to debit an account but found no record of a prior credit/i.test(m)) return "This wallet needs a little devnet SOL for network fees. Use Get test funds.";
  if (/insufficient funds|0x1\b/i.test(m)) return "Not enough test USDC in this wallet. Use Get test funds.";
  if (/blockhash not found|block height exceeded|expired/i.test(m)) return "The network took too long and the request expired. Nothing was charged; try again.";
  if (/failed to fetch|network|timeout|503|502/i.test(m)) return "Couldn't reach Solana devnet. Check your connection and try again.";
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(m);
  const code = hex ? parseInt(hex[1]!, 16) : Number(/"Custom":(\d+)/.exec(m)?.[1] ?? NaN);
  if (Number.isFinite(code) && (FRIENDLY[code] || PROGRAM[code])) return FRIENDLY[code] ?? PROGRAM[code]!;
  if (/wallet not connected|connect a wallet/i.test(m)) return "Connect a wallet first.";
  return m.length > 160 ? `${m.slice(0, 160)}…` : m;
}
