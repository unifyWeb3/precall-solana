use anchor_lang::prelude::*;

#[error_code]
pub enum PrecallError {
    #[msg("The program is paused for new calls and unlocks.")]
    Paused,
    #[msg("Only the admin can do this.")]
    NotAdmin,
    #[msg("The resolver key cannot own a desk.")]
    ResolverCannotOwnDesk,
    #[msg("Every gate must pass before a call can be published.")]
    GatesNotPassed,
    #[msg("The bond is below the minimum.")]
    BondTooSmall,
    #[msg("Kickoff must be in the future.")]
    LockInPast,
    #[msg("The reveal deadline must be after kickoff and within the allowed window.")]
    BadRevealDeadline,
    #[msg("Confidence must be between 0 and 10000 basis points.")]
    BadConfidence,
    #[msg("The market account is not owned by the pm-AMM program.")]
    WrongMarketOwner,
    #[msg("The pm-AMM account layout changed (discriminator or size mismatch); refusing to read it.")]
    PmAmmLayoutChanged,
    #[msg("The pm-AMM market must have exactly 3 outcomes (home, draw, away).")]
    NotThreeOutcomes,
    #[msg("The pm-AMM market is already resolved.")]
    MarketAlreadyResolved,
    #[msg("The pm-AMM market's resolution authority is not the configured resolver.")]
    WrongResolutionAuthority,
    #[msg("The pm-AMM market must keep trading past kickoff for long enough.")]
    MarketEndsTooEarly,
    #[msg("This call is locked: kickoff has passed.")]
    CallLocked,
    #[msg("Only the configured relayer can unlock on someone else's behalf.")]
    NotRelayer,
    #[msg("The payer must be the beneficiary for a direct unlock.")]
    BeneficiaryMismatch,
    #[msg("Reveal is only allowed between kickoff and the reveal deadline.")]
    RevealWindowClosed,
    #[msg("The call was already revealed.")]
    AlreadyRevealed,
    #[msg("Outcome index must be 0 (home), 1 (draw) or 2 (away).")]
    BadOutcome,
    #[msg("The reveal does not match the commitment.")]
    CommitmentMismatch,
    #[msg("The pm-AMM market is not resolved yet.")]
    MarketNotResolved,
    #[msg("The resolution was already observed.")]
    AlreadyObserved,
    #[msg("The resolution has not been observed yet.")]
    ResolutionNotObserved,
    #[msg("The settlement delay has not passed yet.")]
    SettlementDelayActive,
    #[msg("The desk can still reveal; wait for the reveal deadline.")]
    RevealStillOpen,
    #[msg("The call is already settled.")]
    AlreadySettled,
    #[msg("The call is not settled yet.")]
    NotSettled,
    #[msg("Nothing to claim for this result.")]
    NothingToClaim,
    #[msg("Already claimed.")]
    AlreadyClaimed,
    #[msg("Not every claim has been made yet.")]
    ClaimsOutstanding,
    #[msg("Penalty must be at least 50% and the payout cap at most 100%.")]
    BadPayoutParams,
    #[msg("The desk cannot unlock its own call.")]
    DeskCannotUnlock,
    #[msg("Arithmetic overflow.")]
    MathOverflow,
    #[msg("Backup write is outside the ciphertext or empty.")]
    BackupOutOfRange,
    #[msg("Only the desk that wrote the backup can change or close it.")]
    NotBackupAuthority,
    #[msg("The backup can be closed only after its call is settled or closed.")]
    BackupCallNotSettled,
    #[msg("The call record must be written before the call locks.")]
    RecordTooLate,
    #[msg("Market line prices must each be 1..=9999 bps and sum to 9000..=11000.")]
    BadLine,
    #[msg("The call record can be finalized only once the call is settled.")]
    RecordCallNotSettled,
}
