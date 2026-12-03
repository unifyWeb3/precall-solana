use anchor_lang::prelude::*;

use crate::errors::PrecallError;
use crate::state::*;

#[derive(Accounts)]
pub struct InitDesk<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = authority,
        space = 8 + Desk::INIT_SPACE,
        seeds = [DESK_SEED, authority.key().as_ref()],
        bump
    )]
    pub desk: Account<'info, Desk>,
    pub system_program: Program<'info, System>,
}

pub fn init_desk(ctx: Context<InitDesk>, name: [u8; 32]) -> Result<()> {
    let authority = ctx.accounts.authority.key();
    // The key that resolves markets can never also be the one that is graded by them.
    require_keys_neq!(authority, ctx.accounts.config.resolver, PrecallError::ResolverCannotOwnDesk);
    let desk = &mut ctx.accounts.desk;
    desk.authority = authority;
    desk.name = name;
    desk.bump = ctx.bumps.desk;
    Ok(())
}
