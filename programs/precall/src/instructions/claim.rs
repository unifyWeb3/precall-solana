use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

use crate::errors::PrecallError;
use crate::math::loss_refund;
use crate::state::*;

fn pay_from_vault<'info>(
    call: &Account<'info, Call>,
    vault: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    token_program: &Program<'info, Token>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let bump = [call.bump];
    let seeds: &[&[u8]] = &[CALL_SEED, call.desk.as_ref(), call.market_group.as_ref(), &bump];
    let signer = &[seeds];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: call.to_account_info(),
            },
            signer,
        ),
        amount,
        mint.decimals,
    )
}

/// Permissionless (crankable): funds only ever go to the desk authority or, for a losing call
/// nobody unlocked, to the treasury.
#[derive(Accounts)]
pub struct ClaimDesk<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [DESK_SEED, desk.authority.as_ref()], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, has_one = desk)]
    pub call: Box<Account<'info, Call>>,
    #[account(mut, seeds = [VAULT_SEED, call.key().as_ref()], bump = call.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint)]
    pub destination: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn claim_desk(ctx: Context<ClaimDesk>) -> Result<()> {
    let call = &ctx.accounts.call;
    require!(call.is_settled(), PrecallError::NotSettled);
    require!(!call.desk_claimed, PrecallError::AlreadyClaimed);
    let (recipient, amount) = match call.result {
        CallResult::Win => (
            ctx.accounts.desk.authority,
            call.bond.checked_add(call.total_unlock_paid).ok_or(PrecallError::MathOverflow)?,
        ),
        CallResult::Void => (ctx.accounts.desk.authority, call.bond),
        // A lost bond with no unlockers to pay is slashed to the treasury.
        CallResult::Loss | CallResult::NoReveal if call.unlock_count == 0 => {
            (ctx.accounts.config.treasury, call.bond)
        }
        _ => return err!(PrecallError::NothingToClaim),
    };
    require_keys_eq!(ctx.accounts.destination.owner, recipient, PrecallError::BeneficiaryMismatch);
    pay_from_vault(
        &ctx.accounts.call,
        &ctx.accounts.vault,
        &ctx.accounts.usdc_mint,
        &ctx.accounts.destination,
        &ctx.accounts.token_program,
        amount,
    )?;
    let call_key = ctx.accounts.call.key();
    ctx.accounts.call.desk_claimed = true;
    emit!(Claimed { call: call_key, to: recipient, amount });
    Ok(())
}

/// Permissionless (crankable): pays the unlock's beneficiary and returns the Unlock rent to
/// whoever paid it.
#[derive(Accounts)]
pub struct ClaimUnlocker<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub call: Box<Account<'info, Call>>,
    #[account(
        mut,
        seeds = [UNLOCK_SEED, call.key().as_ref(), unlock.beneficiary.as_ref()],
        bump = unlock.bump,
        has_one = call,
        close = rent_receiver
    )]
    pub unlock: Box<Account<'info, Unlock>>,
    /// CHECK: must be the Unlock's original payer; receives the closed account's rent.
    #[account(mut, address = unlock.payer)]
    pub rent_receiver: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_SEED, call.key().as_ref()], bump = call.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = unlock.beneficiary)]
    pub destination: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn claim_unlocker(ctx: Context<ClaimUnlocker>) -> Result<()> {
    let call = &ctx.accounts.call;
    require!(call.is_settled(), PrecallError::NotSettled);
    let amount = ctx.accounts.unlock.amount;
    let is_last = call.claims_done.checked_add(1).ok_or(PrecallError::MathOverflow)? == call.unlock_count;
    let payout = match call.result {
        // The desk was right: the unlocker got what they paid for. Only the rent comes back.
        CallResult::Win => 0,
        CallResult::Void => amount,
        CallResult::Loss | CallResult::NoReveal => {
            if is_last {
                // Everything left in the vault belongs to unlockers: the last one takes the dust.
                ctx.accounts.vault.amount
            } else {
                loss_refund(amount, call.bond, call.total_unlock_paid)?
            }
        }
        CallResult::None => return err!(PrecallError::NotSettled),
    };
    pay_from_vault(
        &ctx.accounts.call,
        &ctx.accounts.vault,
        &ctx.accounts.usdc_mint,
        &ctx.accounts.destination,
        &ctx.accounts.token_program,
        payout,
    )?;
    let call_key = ctx.accounts.call.key();
    let to = ctx.accounts.unlock.beneficiary;
    let call = &mut ctx.accounts.call;
    call.claims_done = call.claims_done.checked_add(1).ok_or(PrecallError::MathOverflow)?;
    emit!(Claimed { call: call_key, to, amount: payout });
    Ok(())
}

#[derive(Accounts)]
pub struct CloseCall<'info> {
    #[account(seeds = [DESK_SEED, desk.authority.as_ref()], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    /// CHECK: the desk authority paid the Call and vault rent and gets it back.
    #[account(mut, address = desk.authority)]
    pub desk_authority: UncheckedAccount<'info>,
    #[account(mut, has_one = desk, close = desk_authority)]
    pub call: Box<Account<'info, Call>>,
    #[account(mut, seeds = [VAULT_SEED, call.key().as_ref()], bump = call.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn close_call(ctx: Context<CloseCall>) -> Result<()> {
    let call = &ctx.accounts.call;
    require!(call.is_settled(), PrecallError::NotSettled);
    require!(call.claims_done == call.unlock_count, PrecallError::ClaimsOutstanding);
    let desk_side_due = match call.result {
        CallResult::Win | CallResult::Void => true,
        CallResult::Loss | CallResult::NoReveal => call.unlock_count == 0,
        CallResult::None => return err!(PrecallError::NotSettled),
    };
    require!(!desk_side_due || call.desk_claimed, PrecallError::ClaimsOutstanding);
    require!(ctx.accounts.vault.amount == 0, PrecallError::ClaimsOutstanding);

    let bump = [call.bump];
    let seeds: &[&[u8]] = &[CALL_SEED, call.desk.as_ref(), call.market_group.as_ref(), &bump];
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.desk_authority.to_account_info(),
            authority: ctx.accounts.call.to_account_info(),
        },
        &[seeds],
    ))
}
