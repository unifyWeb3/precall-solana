// Public evidence shown on /proof. Every signature and address here is re-checked against chain by
// scripts/verify-claims.ts (docs/CLAIMS.md); nothing in this file is a claim the chain can't back.
export const LAZIO = {
  call: "VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY",
  label: "Lazio v Atalanta, Serie A, Dec 6 (kickoff 14:00 UTC)",
  steps: [
    ["Published (fingerprint + 20 USDC stake)", "5akgvkRjmDHRG3Fgj1DUsiXsaQ9MfXY9G1sbQMLQew9L5krcdyhvb1AFKRj8GTcT4NoQ3ryoz5xoTpLxHMqfgs7i"],
    ["Resolved 2-2 (three sources agreed)", "2PyPErviojHGWPE7oTFqJjPMxPKeziD47tEnDMGhqRAMQCCD7HDzHYsJYiH5sCXtMYavs4dLekE9ZmiWrAPPwyyn"],
    ["Settled: pick wrong, 18 USDC to the forfeited-stake vault", "3Uj2jiP4Q5uQpokGKc2qeEx4rpUYgAYmNgw1yByjSK19gcuvXF8vkcW2fMLpdusD9eetSCrmwixAU6pE9umRQKz2"],
    ["An unlocker claimed 2 USDC (1 back + 1 from the stake)", "MUmpgCpNvWNEpfuGMR2V2b9pT38nr41BBnSnxiGdXPGAPE6jWW2nu3Ap4Sw1JCm1wrMdh14WfTCjtMqjvyH4zZF"],
  ] as [string, string][],
  unlockers: 2,
  paidOutUsdc: 4,
  forfeitedUsdc: 18,
};

/** Dec 6: the laptop worker was asleep, so trading on Lazio stayed open after kickoff + 15 min. */
export const LAZIO_INCIDENT = {
  dueUtc: "14:15",
  closedUtc: "18:24",
  minutesLate: 249,
  wallet: "CrBZXDbvrYuCuSSYx2owhgWrW3HpVbamYL8curaA8jiE",
  swaps: [
    ["14:25:58 UTC", "2CEf4KHYe87RBbzixuFYCc1BP7AGz65j92UqNo4dZ1oaA6ENYDHFZ7y3aU4CyGfR84WZ6ad1LtNfstJ1UJzffDjg"],
    ["14:26:52 UTC", "2aheCNbna6SZgXuVjjxRgzBZ2CD6gQTK5YpKZ51h1rRwpThbyPco87cW9LRhmhrG5v7gfr8jJ7N6idgYFADwzUYm"],
    ["14:27:39 UTC", "3C94vRFQ1EivA2bCg32DBZ3SuBEse9dJayB7F7TNPhugXUvY3GPWKkPDLmAvf9FsEU6qvcU1FfkkgYux7PTtM5VN"],
  ] as [string, string][],
  withdraws: ["5thkvPSkdTGqqm9EUyjXmDgewvPV6Ej934vrFDBXr9emMbSKGykfc4cYnocXgnY9UoSV1mVtSMkAQKZsbcfT6ywA"],
};

export const VAULT = "4deaGS7MDmZTZegGNbvFyegsacotsTHiia6gzxNj9kQ7";
export const UPGRADE_AUTHORITY = "AM3HyswRdhBUi2tZzBdEkqK3NL41HNSDFG9Sa3BMFJmC";
