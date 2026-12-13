// Council gate thresholds, set during Dec 1-8, 2026 from this week's data. Every value has a
// one-line reason. Data:
// research/evidence/gate-analysis.json (58 ESPN fixtures Dec 3-8 with DraftKings 1X2 odds;
// pm-AMM source sparkfun-labs/pm-amm @ d5b407b). README lists these values.

export const GATES = {
  // Desk "Sharp" (selective). These are the original thresholds, unchanged.
  timing: {
    /** Commit at least 45 min before kickoff: a buyer needs time to unlock and tail before lock_ts (unlocks close at kickoff). */
    minLeadMin: 45,
    /** Commit at most 24 h before kickoff: pm-AMM depth is L0*sqrt(T-t), so a market opened 24 h out keeps sqrt(2.5/26.5)=31% of its depth at kickoff vs 22% at 48 h. */
    maxLeadH: 24,
    /** The fair-price odds snapshot must be at most 3 h old at publish: odds move with team news. */
    maxOddsAgeMin: 180,
    /** Evidence must have been fetched at most 6 h before publish, so the packet reflects the same news cycle. */
    maxEvidenceAgeH: 6,
  },
  liquidity: {
    /** Reference tail trade: 10 mUSDC, what our in-app faucet gives a new user. */
    referenceTradeUsdc: 10,
    /** That trade may move the called leg at most 5 points at kickoff: below the median bookmaker margin (5.6%), so slippage costs a tailer less than a bookmaker would. */
    maxImpactPtsAtKickoff: 5,
    /** Sum of leg prices within 3 points of 100%: tighter than the smallest bookmaker margin seen (p10 4.5%); a larger drift means stale or pushed prices. */
    maxGroupDriftPts: 3,
  },
  evidence: {
    /** Required packet fields: each was present for 58/58 fixtures, so a missing one means a broken feed, not a quiet match. */
    requiredFields: ["bookmakerOdds", "lastFiveBothTeams", "standings"] as const,
    /** Lineups are optional: 0/58 fixtures had them 3 days out; requiring them would block every call before team sheets. */
    optionalFields: ["lineups", "leagueNews"] as const,
    /** At least 2 independent providers in the packet (ESPN stats + DraftKings odds today); one feed alone can be wrong without anyone noticing. */
    minProviders: 2,
    /** Each voting role must cite at least 1 evidence item from the packet; an uncited vote is discarded. */
    minCitationsPerVote: 1,
    /** At least 4 distinct evidence items cited across the council, so the call is not built on one stat. */
    minDistinctCitations: 4,
    /** At least 3 of the 4 non-skeptic roles (tactical, stats, squad, context) must back the same outcome with valid citations. */
    minAgreeingRoles: 3,
    /** The skeptic can veto: any counterpoint it rates "high" that no other role rebuts blocks the call. */
    skepticVeto: true,
    /** Tags a packet must contain at least one source-backed item of (mirrors requiredFields, by topic). */
    requiredTags: ["market_odds", "form_stats", "standings"] as const,
    /**
     * Per-role citation routing: a vote counts only if its citations include at least one item with
     * one of these tags. Tactical judges form, stats anchors on the bookmaker price, squad judges
     * availability (lineups when present, otherwise form/fixture dates), context judges table/H2H/news.
     */
    roleRequiredTags: {
      tactical: ["form_stats"],
      stats: ["market_odds"],
      squad: ["injury_lineup", "form_stats"],
      context: ["standings", "head_to_head", "tactical_news", "fixture_context"],
    } as const,
  },
  confidence: {
    /** Council probability must beat the de-vigged market price by at least 6 points: more than the median bookmaker margin (5.6%), so the edge is bigger than what a bookmaker charges. */
    minEdgePts: 6,
    /** Floor 40%: about the weakest favourite in the sample (p10 de-vigged favourite 39.7%); below that a "call" is a long shot. */
    minConfidence: 0.4,
    /** Ceiling 90%: above the strongest favourite seen (82.6%) by a margin; a higher claim is overconfidence and is rejected, not capped. */
    maxConfidence: 0.9,
  },
} as const;

export type GateConfig = {
  timing: { minLeadMin: number; maxLeadH: number; maxOddsAgeMin: number; maxEvidenceAgeH: number };
  liquidity: { referenceTradeUsdc: number; maxImpactPtsAtKickoff: number; maxGroupDriftPts: number };
  evidence: Omit<(typeof GATES)["evidence"], "requiredFields" | "optionalFields"> & { requiredFields: readonly string[]; optionalFields: readonly string[] };
  confidence: { minEdgePts: number; minConfidence: number; maxConfidence: number };
};

/**
 * Desk "Volume" (prolific). Same timing, liquidity and evidence gates as Sharp (it still needs
 * the full evidence packet, 3 of 4 roles agreeing and no unanswered skeptic veto); only the two
 * confidence minimums are lower. Brier scores on the Desks page show which policy is right.
 */
export const VOLUME_GATES: GateConfig = {
  ...GATES,
  confidence: {
    /** Edge >= 3 points: half the median bookmaker margin (5.6%); tests whether smaller edges are real instead of assuming they are noise. */
    minEdgePts: 3,
    /** Floor 35%: just above the 1/3 base rate of a 3-way market, so the desk can call underdogs and draws Sharp never touches. */
    minConfidence: 0.35,
    /** Ceiling unchanged at 90%: overconfidence is rejected for both desks. */
    maxConfidence: GATES.confidence.maxConfidence,
  },
};

export const DESK_GATES = {
  sharp: { key: "desk-sharp", name: "Sharp", gates: GATES as GateConfig },
  volume: { key: "desk-volume", name: "Volume", gates: VOLUME_GATES },
} as const;
export type DeskId = keyof typeof DESK_GATES;

/**
 * Funnel only (code checks before any model call). Seed sizing from pm-AMM math
 * (scripts/debug/impact.ts, calibrated on a live devnet leg: lEff at deposit ~1.58 x USDC deposited).
 */
export const FUNNEL = {
  /** Market opened this many hours before kickoff (publish happens just before, within timing.maxLeadH). */
  plannedMarketLeadH: 12,
  /** Most mock USDC the treasury puts in one leg: ~4 concurrent 3-leg markets per 5,000 mUSDC of hourly faucet sweeps. */
  maxSeedPerLegUsdc: 400,
  /** Conservative depth per USDC deposited (live leg measured 1.58). */
  lEffPerUsdcAtDeposit: 1.5,
} as const;

/** The five council roles, each a separate model call; the skeptic votes last and can veto. */
export const ROLES = ["tactical", "stats", "squad", "context", "skeptic"] as const;
export type Role = (typeof ROLES)[number];

/** Program gate bits (programs/precall/src/state.rs): publish_call requires all four. */
export const GATE_BITS = { timing: 1, liquidity: 2, evidence: 4, confidence: 8 } as const;
