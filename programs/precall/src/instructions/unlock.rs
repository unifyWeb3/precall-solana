use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::errors::PrecallError;
use crate::state::*;

/// Shared by `unlock` (payer == beneficiary) and `unlock_for` (payer == config.relayer).
#[derive(Accounts)]
pub struct UnlockCall<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: any wallet; it is the key that later receives refunds. Checked in the handler.
    pub beneficiary: UncheckedAccount<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [DESK_SEED, desk.authority.as_ref()], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, has_one = desk)]
    pub call: Box<Account<'info, Call>>,
    #[account(
        init,
        payer = payer,
        space = 8 + Unlock::INIT_SPACE,
        seeds = [UNLOCK_SEED, call.key().as_ref(), beneficiary.key().as_ref()],
        bump
    )]
    pub unlock: Box<Account<'info, Unlock>>,
    #[account(mut, seeds = [VAULT_SEED, call.key().as_ref()], bump = call.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = payer)]
    pub payer_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn unlock(ctx: Context<UnlockCall>, via_relayer: bool) -> Result<()> {
    let config = &ctx.accounts.config;
    let payer = ctx.accounts.payer.key();
    let beneficiary = ctx.accounts.beneficiary.key();
    if via_relayer {
        require_keys_eq!(payer, config.relayer, PrecallError::NotRelayer);
    } else {
        require_keys_eq!(payer, beneficiary, PrecallError::BeneficiaryMismatch);
    }
    // The desk authority can neither pay for nor benefit from an unlock of its own call. Other
    // wallets it controls are bounded by the penalty and payout cap applied at settle.
    let desk_authority = ctx.accounts.desk.authority;
    require_keys_neq!(payer, desk_authority, PrecallError::DeskCannotUnlock);
    require_keys_neq!(beneficiary, desk_authority, PrecallError::DeskCannotUnlock);
    require!(!config.paused, PrecallError::Paused);

    let now = Clock::get()?.unix_timestamp;
    let call = &ctx.accounts.call;
    require!(now < call.lock_ts, PrecallError::CallLocked);
    require!(call.resolution_seen_ts == 0, PrecallError::CallLocked);
    let price = call.unlock_price;

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.payer_token.to_account_info(),
                mint: ctx.accounts.usdc_mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.payer.to_account_info(),
            },
        ),
        price,
        ctx.accounts.usdc_mint.decimals,
    )?;

    let call_key = ctx.accounts.call.key();
    let u = &mut ctx.accounts.unlock;
    u.call = call_key;
    u.beneficiary = beneficiary;
    u.payer = payer;
    u.amount = price;
    u.bump = ctx.bumps.unlock;

    let call = &mut ctx.accounts.call;
    call.unlock_count = call.unlock_count.checked_add(1).ok_or(PrecallError::MathOverflow)?;
    call.total_unlock_paid = call
        .total_unlock_paid
        .checked_add(price)
        .ok_or(PrecallError::MathOverflow)?;

    emit!(CallUnlocked { call: call_key, beneficiary, payer, amount: price });
    Ok(())
}
