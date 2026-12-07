/** Short reason from a failed simulation: the program's own error message when there is one. */
export function simReason(err: unknown, logs: string[] | null): string {
  const msg = logs?.map((l) => /Error Message: (.*)$/.exec(l)?.[1] ?? /Program log: (Error.*)$/.exec(l)?.[1]).find(Boolean);
  if (msg) return msg;
  if (logs?.some((l) => /insufficient lamports|insufficient funds/i.test(l))) return "not enough SOL or test USDC; use Get test funds";
  return JSON.stringify(err);
}
