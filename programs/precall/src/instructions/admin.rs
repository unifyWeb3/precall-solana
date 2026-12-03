use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::errors::PrecallError;
use crate::program::Precall;
use crate::state::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ConfigParams {
    pub admin: Pubkey,
    pub resolver: Pubkey,
    pub relayer: Pubkey,
    pub pm_amm_program: Pubkey,
    pub settlement_delay_secs: i64,
    pub reveal_window_secs: i64,
    pub min_post_lock_trading_secs: i64,
    pub min_bond: u64,
    pub penalty_bps: u16,
    pub payout_cap_bps: u16,
}

/// Only the program's upgrade authority can create the config, so nobody can front-run it.
#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub upgrade_authority: Signer<'info>,
    #[account(
        init,
        payer = upgrade_authority,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Box<Account<'info, Config>>,
    /// Insurance vault: owned by the config PDA. The program has no withdraw instruction for it.
    #[account(
        init,
        payer = upgrade_authority,
        seeds = [INSURANCE_SEED],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub insurance_vault: Box<Account<'info, TokenAccount>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, Precall>,
    #[account(constraint = program_data.upgrade_authority_address == Some(upgrade_authority.key()))]
    pub program_data: Account<'info, ProgramData>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ PrecallError::NotAdmin)]
    pub config: Account<'info, Config>,
}

fn apply(config: &mut Config, p: &ConfigParams) -> Result<()> {
    require!(p.settlement_delay_secs >= 0, PrecallError::BadRevealDeadline);
    require!(p.reveal_window_secs > 0, PrecallError::BadRevealDeadline);
    require!(p.min_post_lock_trading_secs >= 0, PrecallError::MarketEndsTooEarly);
    require_keys_neq!(p.resolver, p.relayer, PrecallError::ResolverCannotOwnDesk);
    require!(
        p.penalty_bps >= MIN_PENALTY_BPS
            && u64::from(p.penalty_bps) <= BPS
            && p.payout_cap_bps <= MAX_PAYOUT_CAP_BPS,
        PrecallError::BadPayoutParams
    );
    config.admin = p.admin;
    config.resolver = p.resolver;
    config.relayer = p.relayer;
    config.pm_amm_program = p.pm_amm_program;
    config.settlement_delay_secs = p.settlement_delay_secs;
    config.reveal_window_secs = p.reveal_window_secs;
    config.min_post_lock_trading_secs = p.min_post_lock_trading_secs;
    config.min_bond = p.min_bond;
    config.penalty_bps = p.penalty_bps;
    config.payout_cap_bps = p.payout_cap_bps;
    Ok(())
}

pub fn init_config(ctx: Context<InitConfig>, params: ConfigParams) -> Result<()> {
    let config = &mut ctx.accounts.config;
    apply(config, &params)?;
    config.usdc_mint = ctx.accounts.usdc_mint.key();
    config.insurance_vault = ctx.accounts.insurance_vault.key();
    config.paused = false;
    config.bump = ctx.bumps.config;
    Ok(())
}

/// The mint is fixed at init: changing it would strand open vaults.
pub fn update_config(ctx: Context<UpdateConfig>, params: ConfigParams) -> Result<()> {
    apply(&mut ctx.accounts.config, &params)
}

pub fn set_paused(ctx: Context<UpdateConfig>, paused: bool) -> Result<()> {
    ctx.accounts.config.paused = paused;
    Ok(())
}
