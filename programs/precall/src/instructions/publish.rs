use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::errors::PrecallError;
use crate::pm_amm_layout::{read_group, ONE_X_TWO_LEGS};
use crate::state::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PublishCallArgs {
    pub commitment: [u8; 32],
    pub bond: u64,
    pub unlock_price: u64,
    pub lock_ts: i64,
    pub reveal_deadline: i64,
    pub gates_bitmap: u8,
    pub confidence_bps: u16,
}

#[derive(Accounts)]
pub struct PublishCall<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DESK_SEED, authority.key().as_ref()], bump = desk.bump, has_one = authority)]
    pub desk: Box<Account<'info, Desk>>,
    /// CHECK: pm-AMM GroupMarket; owner, discriminator, size and fields checked in the handler.
    pub market_group: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + Call::INIT_SPACE,
        seeds = [CALL_SEED, desk.key().as_ref(), market_group.key().as_ref()],
        bump
    )]
    pub call: Box<Account<'info, Call>>,
    #[account(
        init,
        payer = authority,
        seeds = [VAULT_SEED, call.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = call,
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = authority)]
    pub authority_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn publish_call(ctx: Context<PublishCall>, args: PublishCallArgs) -> Result<()> {
    let config = &ctx.accounts.config;
    let now = Clock::get()?.unix_timestamp;

    require!(!config.paused, PrecallError::Paused);
    require!(args.gates_bitmap == ALL_GATES, PrecallError::GatesNotPassed);
    require!(args.bond >= config.min_bond && args.bond > 0, PrecallError::BondTooSmall);
    require!(args.unlock_price > 0, PrecallError::BondTooSmall);
    require!(
        args.confidence_bps > 0 && u64::from(args.confidence_bps) <= BPS,
        PrecallError::BadConfidence
    );
    require!(args.lock_ts > now, PrecallError::LockInPast);
    let window = args
        .reveal_deadline
        .checked_sub(args.lock_ts)
        .ok_or(PrecallError::MathOverflow)?;
    require!(window > 0 && window <= config.reveal_window_secs, PrecallError::BadRevealDeadline);

    // The market: a live pm-AMM 1X2 group that only the configured resolver can resolve, and
    // that keeps trading after kickoff (desks buy their own position only after lock_ts).
    let group = read_group(&ctx.accounts.market_group.to_account_info(), &config.pm_amm_program)?;
    require!(group.leg_count == ONE_X_TWO_LEGS, PrecallError::NotThreeOutcomes);
    require!(!group.resolved, PrecallError::MarketAlreadyResolved);
    require_keys_eq!(group.authority, config.resolver, PrecallError::WrongResolutionAuthority);
    let min_end = args
        .lock_ts
        .checked_add(config.min_post_lock_trading_secs)
        .ok_or(PrecallError::MathOverflow)?;
    require!(group.end_ts >= min_end, PrecallError::MarketEndsTooEarly);

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.authority_token.to_account_info(),
                mint: ctx.accounts.usdc_mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.authority.to_account_info(),
            },
        ),
        args.bond,
        ctx.accounts.usdc_mint.decimals,
    )?;

    let call_key = ctx.accounts.call.key();
    let desk_key = ctx.accounts.desk.key();
    let call = &mut ctx.accounts.call;
    call.desk = desk_key;
    call.market_group = ctx.accounts.market_group.key();
    call.commitment = args.commitment;
    call.bond = args.bond;
    call.unlock_price = args.unlock_price;
    call.lock_ts = args.lock_ts;
    call.reveal_deadline = args.reveal_deadline;
    call.gates_bitmap = args.gates_bitmap;
    call.confidence_bps = args.confidence_bps;
    call.revealed = false;
    call.revealed_outcome = NO_OUTCOME;
    call.resolved_outcome = NO_OUTCOME;
    call.result = CallResult::None;
    call.bump = ctx.bumps.call;
    call.vault_bump = ctx.bumps.vault;

    let desk = &mut ctx.accounts.desk;
    desk.calls = desk.calls.checked_add(1).ok_or(PrecallError::MathOverflow)?;
    desk.total_bonded = desk.total_bonded.checked_add(args.bond).ok_or(PrecallError::MathOverflow)?;

    emit!(CallPublished {
        call: call_key,
        desk: desk_key,
        market_group: ctx.accounts.market_group.key(),
        bond: args.bond,
        unlock_price: args.unlock_price,
        lock_ts: args.lock_ts,
    });
    Ok(())
}
