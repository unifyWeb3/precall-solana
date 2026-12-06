// Lazio v Atalanta, 2026-12-06: the first real pick through the whole money path, including what
// went wrong operationally. Every step is a devnet transaction; times (UTC, Dec 6) are block times
// read from chain with scripts/debug/sig-times.ts on 2026-12-06.
export const CASE_STUDY = {
  call: "VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY",
  title: "Lazio v Atalanta: a wrong pick, paid back",
  summary: "The Volume analyst picked Lazio to win at 52% confidence when the market said 46%. The match ended 2-2. The stake paid everyone who unlocked: 2 USDC back for each 1 USDC unlock.",
  steps: [
    { at: "03:47", what: "Pick locked on chain, fingerprint only", sig: "5akgvkRjmDHRG3Fgj1DUsiXsaQ9MfXY9G1sbQMLQew9L5krcdyhvb1AFKRj8GTcT4NoQ3ryoz5xoTpLxHMqfgs7i" },
    { at: "03:47", what: "Market line at publish recorded (Home 46¢, Draw 24¢, Away 29¢)", sig: "BGMvFMDLeew4bUEUyA4wqawKQiM1rfgwEke8DtKqKBwH3vre6PCGHh66evt6rFwA6iqsTzhFw9xTCzWK1u3AMPz" },
    { at: "18:24", what: "Trading closed (due 14:15; our worker was offline, see note)", sig: "5thkvPSkdTGqqm9EUyjXmDgewvPV6Ej934vrFDBXr9emMbSKGykfc4cYnocXgnY9UoSV1mVtSMkAQKZsbcfT6ywA" },
    { at: "18:24", what: "Pick revealed: Home. The program checked it against the fingerprint", sig: "39L11xZKMHLWUUMpARbL1yKjnKznu12ZRheUhVeZUfiYopFME235d8789n765esToBm3U9jvpN5YJhhyXJbFKJ7L" },
    { at: "18:24", what: "Market resolved to Draw (2-2)", sig: "2PyPErviojHGWPE7oTFqJjPMxPKeziD47tEnDMGhqRAMQCCD7HDzHYsJYiH5sCXtMYavs4dLekE9ZmiWrAPPwyyn" },
    { at: "18:24", what: "Sources recorded: ESPN, LiveScore and football-data.org all agreed", sig: "22XnPS8LjxjCvKAJ41jCeJCH4HdMqZ2MSDKQBRjujnyzPbYupjs8yv4CygUk6auVEuxDrnQQaZt5rvUgD7mQEYdL" },
    { at: "18:35", what: "Settled as a wrong pick: each of the 2 unlockers is owed 2 USDC (1 back + 1 from the stake)", sig: "3Uj2jiP4Q5uQpokGKc2qeEx4rpUYgAYmNgw1yByjSK19gcuvXF8vkcW2fMLpdusD9eetSCrmwixAU6pE9umRQKz2" },
    { at: "18:37", what: "Our test wallet claimed 2 USDC for the 1 USDC it paid", sig: "MUmpgCpNvWNEpfuGMR2V2b9pT38nr41BBnSnxiGdXPGAPE6jWW2nu3Ap4Sw1JCm1wrMdh14WfTCjtMqjvyH4zZF" },
  ],
  note: "Honest note: our worker runs on a laptop that was asleep, so trading closed four hours late and the market kept trading during the match. On devnet this cost nothing real; it is why a hosted worker comes before mainnet.",
} as const;
