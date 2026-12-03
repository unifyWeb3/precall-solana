use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::errors::PrecallError;
use crate::instructions::claim::pay_from_vault;
use crate::math::{brier_bps, loss_split};
use crate::pm_amm_layout::read_group;
use crate::state::*;

#[derive(Accounts)]
pub struct ObserveResolution<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, has_one = market_group)]
    pub call: Account<'info, Call>,
    /// CHECK: pm-AMM GroupMarket; owner/discriminator/size checked by `read_group`.
    pub market_group: UncheckedAccount<'info>,
}

/// Anyone can record the pm-AMM resolution. This starts the settlement delay.
pub fn observe_resolution(ctx: Context<ObserveResolution>) -> Result<()> {
    let call = &mut ctx.accounts.call;
    require!(!call.is_settled(), PrecallError::AlreadySettled);
    require!(call.resolution_seen_ts == 0, PrecallError::AlreadyObserved);
    let group = read_group(
        &ctx.accounts.market_group.to_account_info(),
        &ctx.accounts.config.pm_amm_program,
    )?;
    require!(group.resolved, PrecallError::MarketNotResolved);
    let resolved_outcome = match group.outcome() {
        None => CANCELLED,
        Some(leg) if leg < 3 => leg,
        Some(_) => return err!(PrecallError::PmAmmLayoutChanged),
    };
    let now = Clock::get()?.unix_timestamp;
    call.resolved_outcome = resolved_outcome;
    // 0 is the "unseen" marker; a real clock is never 0, but guard anyway.
    call.resolution_seen_ts = now.max(1);
    emit!(ResolutionObserved { call: call.key(), resolved_outcome, ts: now });
    Ok(())
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DESK_SEED, desk.authority.as_ref()], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, has_one = desk)]
    pub call: Box<Account<'info, Call>>,
    #[account(mut, seeds = [VAULT_SEED, call.key().as_ref()], bump = call.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.insurance_vault)]
    pub insurance_vault: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

pub fn settle(ctx: Context<Settle>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let call = &mut ctx.accounts.call;
    require!(!call.is_settled(), PrecallError::AlreadySettled);
    require!(call.resolution_seen_ts != 0, PrecallError::ResolutionNotObserved);
    let ready_at = call
        .resolution_seen_ts
        .checked_add(ctx.accounts.config.settlement_delay_secs)
        .ok_or(PrecallError::MathOverflow)?;
    require!(now >= ready_at, PrecallError::SettlementDelayActive);

    let result = if call.resolved_outcome == CANCELLED {
        CallResult::Void
    } else if call.revealed {
        if call.revealed_outcome == call.resolved_outcome {
            CallResult::Win
        } else {
            CallResult::Loss
        }
    } else {
        require!(now > call.reveal_deadline, PrecallError::RevealStillOpen);
        CallResult::NoReveal
    };
    call.result = result;

    // Loss/NoReveal: fix every unlocker's share now and send the penalty, the capped-out
    // remainder and any rounding dust to the insurance vault. A desk that unlocks its own call
    // from other wallets can therefore never recover more than (bond - penalty).
    if matches!(result, CallResult::Loss | CallResult::NoReveal) {
        let (share, insurance) = loss_split(
            call.bond,
            call.unlock_price,
            call.unlock_count,
            ctx.accounts.config.penalty_bps,
            ctx.accounts.config.payout_cap_bps,
        )?;
        call.unlocker_share = share;
        call.insurance_paid = insurance;
        pay_from_vault(
            &ctx.accounts.call,
            &ctx.accounts.vault,
            &ctx.accounts.usdc_mint,
            &ctx.accounts.insurance_vault,
            &ctx.accounts.token_program,
            insurance,
        )?;
    }
    let call = &ctx.accounts.call;

    let desk = &mut ctx.accounts.desk;
    match result {
        CallResult::Win => desk.wins = desk.wins.checked_add(1).ok_or(PrecallError::MathOverflow)?,
        CallResult::Loss | CallResult::NoReveal => {
            desk.losses = desk.losses.checked_add(1).ok_or(PrecallError::MathOverflow)?;
            desk.total_slashed = desk
                .total_slashed
                .checked_add(call.bond)
                .ok_or(PrecallError::MathOverflow)?;
        }
        CallResult::Void => desk.voids = desk.voids.checked_add(1).ok_or(PrecallError::MathOverflow)?,
        CallResult::None => return err!(PrecallError::NotSettled),
    }
    if result != CallResult::Void {
        let hit = result == CallResult::Win;
        desk.brier_sum_bps = desk
            .brier_sum_bps
            .checked_add(brier_bps(call.confidence_bps, hit))
            .ok_or(PrecallError::MathOverflow)?;
        desk.brier_n = desk.brier_n.checked_add(1).ok_or(PrecallError::MathOverflow)?;
    }
    emit!(CallSettled { call: call.key(), result });
    Ok(())
}
