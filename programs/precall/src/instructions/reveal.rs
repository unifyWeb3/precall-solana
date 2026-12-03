use anchor_lang::prelude::*;

use crate::errors::PrecallError;
use crate::math::commitment;
use crate::state::*;

#[derive(Accounts)]
pub struct Reveal<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [DESK_SEED, authority.key().as_ref()], bump = desk.bump, has_one = authority)]
    pub desk: Account<'info, Desk>,
    #[account(mut, has_one = desk)]
    pub call: Account<'info, Call>,
}

pub fn reveal(
    ctx: Context<Reveal>,
    outcome: u8,
    salt: [u8; 32],
    reasoning_sha256: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let call_key = ctx.accounts.call.key();
    let call = &mut ctx.accounts.call;
    require!(!call.is_settled(), PrecallError::AlreadySettled);
    require!(!call.revealed, PrecallError::AlreadyRevealed);
    require!(now >= call.lock_ts && now <= call.reveal_deadline, PrecallError::RevealWindowClosed);
    require!(outcome <= 2, PrecallError::BadOutcome);
    require!(
        commitment(&call_key, outcome, &salt, &reasoning_sha256) == call.commitment,
        PrecallError::CommitmentMismatch
    );
    call.revealed = true;
    call.revealed_outcome = outcome;
    call.reasoning_sha256 = reasoning_sha256;
    emit!(CallRevealed { call: call_key, outcome, reasoning_sha256 });
    Ok(())
}
