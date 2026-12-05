use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const DESK_SEED: &[u8] = b"desk";
pub const CALL_SEED: &[u8] = b"call";
pub const UNLOCK_SEED: &[u8] = b"unlock";
pub const VAULT_SEED: &[u8] = b"vault";
pub const INSURANCE_SEED: &[u8] = b"insurance";

/// Gate bits a call must all pass: timing, liquidity, evidence, confidence.
pub const GATE_TIMING: u8 = 1 << 0;
pub const GATE_LIQUIDITY: u8 = 1 << 1;
pub const GATE_EVIDENCE: u8 = 1 << 2;
pub const GATE_CONFIDENCE: u8 = 1 << 3;
pub const ALL_GATES: u8 = GATE_TIMING | GATE_LIQUIDITY | GATE_EVIDENCE | GATE_CONFIDENCE;

pub const BPS: u64 = 10_000;
/// Floor for `Config::penalty_bps`: a losing desk always forfeits at least half its bond,
/// however many of the unlocking wallets it controls. The admin cannot lower this.
pub const MIN_PENALTY_BPS: u16 = 5_000;
/// Ceiling for `Config::payout_cap_bps`: an unlocker's bond share is at most 1x what they paid.
pub const MAX_PAYOUT_CAP_BPS: u16 = 10_000;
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
    /// Config-owned token account (PDA [b"insurance"]). No instruction withdraws from it.
    pub insurance_vault: Pubkey,
    pub usdc_mint: Pubkey,
    pub pm_amm_program: Pubkey,
    pub settlement_delay_secs: i64,
    /// Longest allowed gap between kickoff and the reveal deadline.
    pub reveal_window_secs: i64,
    /// The pm-AMM market must keep trading at least this long after kickoff (desk positions
    /// are only bought after kickoff).
    pub min_post_lock_trading_secs: i64,
    pub min_bond: u64,
    /// Share of a losing bond sent to the insurance vault at settle (>= MIN_PENALTY_BPS).
    pub penalty_bps: u16,
    /// Cap on each unlocker's bond share, as a fraction of what they paid (<= MAX_PAYOUT_CAP_BPS).
    pub payout_cap_bps: u16,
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
    /// Loss/NoReveal: bond share paid to each unlocker on top of their unlock payment.
    pub unlocker_share: u64,
    /// Loss/NoReveal: penalty + capped-out remainder + rounding dust sent to insurance at settle.
    pub insurance_paid: u64,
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

pub const BACKUP_SEED: &[u8] = b"backup";
/// Second sealed copy of the reveal secret under the web view key (served to unlockers before
/// kickoff). Same RevealBackup layout; write_backup / close_backup work on it unchanged.
pub const VIEW_SEED: &[u8] = b"view";
/// Every reveal payload is padded to this many plaintext bytes before encryption, so the
/// ciphertext length says nothing about the outcome or the length of the reasoning.
pub const BACKUP_PLAINTEXT_LEN: usize = 8192;
/// libsodium secretbox: XSalsa20-Poly1305, 24-byte nonce, 16-byte MAC.
pub const BACKUP_NONCE_LEN: usize = 24;
pub const BACKUP_CIPHERTEXT_LEN: usize = BACKUP_PLAINTEXT_LEN + 16;

/// Encrypted off-machine copy of a call's reveal secret (outcome, salt, reasoning), written by
/// the desk before it publishes. The program never sees the key and cannot read it; it only
/// stores bytes and returns the rent once the call is settled or closed.
/// Zero-copy: 8 KiB is too large to deserialize onto the BPF stack.
#[account(zero_copy)]
pub struct RevealBackup {
    pub call: Pubkey,
    pub authority: Pubkey,
    pub nonce: [u8; BACKUP_NONCE_LEN],
    pub ciphertext: [u8; BACKUP_CIPHERTEXT_LEN],
    pub bump: u8,
}

impl RevealBackup {
    pub const SPACE: usize = 8 + 32 + 32 + BACKUP_NONCE_LEN + BACKUP_CIPHERTEXT_LEN + 1;
}

pub const RECORD_SEED: &[u8] = b"record";
/// No outcome / not revealed, in CallRecord fields.
pub const RECORD_NONE: u8 = 255;

/// Permanent public record of a call (never closed). Written by the desk while the call is still
/// open (the pm-AMM line at publish: three leg prices, market-reported by the desk and checkable
/// against pm-AMM history), then completed by anyone once the call is settled, so the desk's
/// record against the market line survives close_call. Holds no pick before the reveal.
#[account]
#[derive(InitSpace)]
pub struct CallRecord {
    pub call: Pubkey,
    pub desk: Pubkey,
    pub market_group: Pubkey,
    pub kickoff_ts: i64,
    pub published_ts: i64,
    /// pm-AMM prices of the home / draw / away legs when the call was published (bps).
    pub line_bps: [u16; 3],
    pub confidence_bps: u16,
    pub bond: u64,
    pub unlock_price: u64,
    /// UTF-8 "Home v Away", zero padded.
    pub label: [u8; 64],
    /// ESPN event id, ASCII, zero padded.
    pub event_id: [u8; 16],
    pub finalized: bool,
    pub revealed_outcome: u8,
    pub resolved_outcome: u8,
    /// CallResult as u8: 0 None, 1 Win, 2 Loss, 3 NoReveal, 4 Void.
    pub result: u8,
    pub unlock_count: u32,
    pub bump: u8,
}
