// What a call's on-chain label says about it. Practice and rehearsal calls are never real matches.
export const isPractice = (label: string) => /^Practice\b/i.test(label) || /TEST MARKET|REHEARSAL/i.test(label);
/** "Lazio v Atalanta" -> ["Lazio", "Atalanta"]; null when the label is not a fixture. */
export function teamsOf(label: string): [string, string] | null {
  const m = /^(?:Practice[^:]*:\s*)?(.+?)\s+v\s+(.+)$/.exec(label);
  return m && !isPractice(label) ? [m[1]!.trim(), m[2]!.trim()] : null;
}
