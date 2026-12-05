use anchor_lang::prelude::*;

use crate::errors::PrecallError;
use crate::state::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordArgs {
    pub line_bps: [u16; 3],
    pub label: [u8; 64],
    pub event_id: [u8; 16],
}

/// The desk writes its call's public record while the call is open (before lock).
#[derive(Accounts)]
pub struct InitRecord<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [DESK_SEED, authority.key().as_ref()], bump = desk.bump, has_one = authority)]
    pub desk: Account<'info, Desk>,
    #[account(has_one = desk)]
    pub call: Account<'info, Call>,
    #[account(init, payer = authority, space = 8 + CallRecord::INIT_SPACE, seeds = [RECORD_SEED, call.key().as_ref()], bump)]
    pub record: Account<'info, CallRecord>,
    pub system_program: Program<'info, System>,
}

pub fn init_record(ctx: Context<InitRecord>, args: RecordArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let call = &ctx.accounts.call;
    require!(now < call.lock_ts, PrecallError::RecordTooLate);
    let mut sum: u32 = 0;
    for p in args.line_bps {
        require!(p >= 1 && p <= 9999, PrecallError::BadLine);
        sum += p as u32;
    }
    require!((9000..=11000).contains(&sum), PrecallError::BadLine);
    let r = &mut ctx.accounts.record;
    r.call = call.key();
    r.desk = call.desk;
    r.market_group = call.market_group;
    r.kickoff_ts = call.lock_ts;
    r.published_ts = now;
    r.line_bps = args.line_bps;
    r.confidence_bps = call.confidence_bps;
    r.bond = call.bond;
    r.unlock_price = call.unlock_price;
    r.label = args.label;
    r.event_id = args.event_id;
    r.finalized = false;
    r.revealed_outcome = RECORD_NONE;
    r.resolved_outcome = RECORD_NONE;
    r.result = 0;
    r.unlock_count = 0;
    r.bump = ctx.bumps.record;
    Ok(())
}

/// Anyone copies the settled outcome into the record (must run before close_call).
#[derive(Accounts)]
pub struct FinalizeRecord<'info> {
    pub call: Account<'info, Call>,
    #[account(mut, seeds = [RECORD_SEED, call.key().as_ref()], bump = record.bump, has_one = call)]
    pub record: Account<'info, CallRecord>,
}

pub fn finalize_record(ctx: Context<FinalizeRecord>) -> Result<()> {
    let call = &ctx.accounts.call;
    require!(call.is_settled(), PrecallError::RecordCallNotSettled);
    let r = &mut ctx.accounts.record;
    r.finalized = true;
    r.revealed_outcome = if call.revealed { call.revealed_outcome } else { RECORD_NONE };
    r.resolved_outcome = call.resolved_outcome;
    r.result = match call.result {
        CallResult::None => 0,
        CallResult::Win => 1,
        CallResult::Loss => 2,
        CallResult::NoReveal => 3,
        CallResult::Void => 4,
    };
    r.unlock_count = call.unlock_count;
    Ok(())
}
