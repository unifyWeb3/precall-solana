use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const DESK_SEED: &[u8] = b"desk";
pub const CALL_SEED: &[u8] = b"call";
pub const UNLOCK_SEED: &[u8] = b"unlock";
pub const VAULT_SEED: &[u8] = b"vault";

/// Gate bits a call must all pass: timing, liquidity, evidence, confidence.
pub const GATE_TIMING: u8 = 1 << 0;
pub const GATE_LIQUIDITY: u8 = 1 << 1;
pub const GATE_EVIDENCE: u8 = 1 << 2;
pub const GATE_CONFIDENCE: u8 = 1 << 3;
pub const ALL_GATES: u8 = GATE_TIMING | GATE_LIQUIDITY | GATE_EVIDENCE | GATE_CONFIDENCE;

pub const BPS: u64 = 10_000;
/// Marker for "no outcome recorded".
pub const NO_OUTCOME: u8 = u8::MAX;
/// `resolved_outcome` value for a cancelled match.
pub const CANCELLED: u8 = 254;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub resolver: Pubkey,
    pub relayer: Pubkey,
    /// Receives the bond of a losing call that nobody unlocked.
    pub treasury: Pubkey,
    pub usdc_mint: Pubkey,
    pub pm_amm_program: Pubkey,
    pub settlement_delay_secs: i64,
    /// Longest allowed gap between kickoff and the reveal deadline.
    pub reveal_window_secs: i64,
    /// The pm-AMM market must keep trading at least this long after kickoff (desk positions
    /// are only bought after kickoff).
    pub min_post_lock_trading_secs: i64,
    pub min_bond: u64,
    pub paused: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Desk {
    pub authority: Pubkey,
    pub name: [u8; 32],
    pub calls: u32,
    pub wins: u32,
    pub losses: u32,
    pub voids: u32,
    pub total_bonded: u64,
    pub total_slashed: u64,
    /// Sum of per-call Brier scores in basis points (0 = perfect, 10000 = worst).
    pub brier_sum_bps: u64,
    pub brier_n: u32,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum CallResult {
    None,
    Win,
    Loss,
    NoReveal,
    Void,
}

#[account]
#[derive(InitSpace)]
pub struct Call {
    pub desk: Pubkey,
    pub market_group: Pubkey,
    /// sha256(call_pubkey || outcome_index u8 || salt [32] || reasoning_sha256 [32])
    pub commitment: [u8; 32],
    pub bond: u64,
    pub unlock_price: u64,
    /// Kickoff. Unlocks close here; reveal and desk positions open here.
    pub lock_ts: i64,
    pub reveal_deadline: i64,
    pub gates_bitmap: u8,
    /// The desk's stated probability for its selected outcome, in basis points.
    pub confidence_bps: u16,
    pub revealed: bool,
    pub revealed_outcome: u8,
    pub reasoning_sha256: [u8; 32],
    /// 0..=2 decided leg, CANCELLED, or NO_OUTCOME until observed.
    pub resolved_outcome: u8,
    pub resolution_seen_ts: i64,
    pub result: CallResult,
    pub unlock_count: u32,
    pub total_unlock_paid: u64,
    pub claims_done: u32,
    pub desk_claimed: bool,
    pub bump: u8,
    pub vault_bump: u8,
}

impl Call {
    pub fn is_settled(&self) -> bool {
        self.result != CallResult::None
    }
}

#[account]
#[derive(InitSpace)]
pub struct Unlock {
    pub call: Pubkey,
    pub beneficiary: Pubkey,
    /// Who paid (and gets the account rent back): the beneficiary, or the relayer for x402.
    pub payer: Pubkey,
    pub amount: u64,
    pub bump: u8,
}

#[event]
pub struct CallPublished {
    pub call: Pubkey,
    pub desk: Pubkey,
    pub market_group: Pubkey,
    pub bond: u64,
    pub unlock_price: u64,
    pub lock_ts: i64,
}

#[event]
pub struct CallUnlocked {
    pub call: Pubkey,
    pub beneficiary: Pubkey,
    pub payer: Pubkey,
    pub amount: u64,
}

#[event]
pub struct CallRevealed {
    pub call: Pubkey,
    pub outcome: u8,
    pub reasoning_sha256: [u8; 32],
}

#[event]
pub struct ResolutionObserved {
    pub call: Pubkey,
    pub resolved_outcome: u8,
    pub ts: i64,
}

#[event]
pub struct CallSettled {
    pub call: Pubkey,
    pub result: CallResult,
}

#[event]
pub struct Claimed {
    pub call: Pubkey,
    pub to: Pubkey,
    pub amount: u64,
}
