//! Precall: bonded, hash-committed soccer calls settled against PREDICT pm-AMM group markets.
//!
//! A desk commits to a pick before kickoff with a USDC bond. Buyers unlock the pick before
//! kickoff. After the pm-AMM 1X2 group resolves (by a dedicated resolver key that can never own
//! a desk), the desk reveals; a losing or unrevealed call pays its bond out to its unlockers.
#![allow(unexpected_cfgs)]
#![allow(clippy::result_large_err)]

use anchor_lang::prelude::*;

pub mod errors;
pub mod instructions;
pub mod math;
pub mod pm_amm_layout;
pub mod state;

use instructions::*;

declare_id!("AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS");

#[program]
pub mod precall {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, params: ConfigParams) -> Result<()> {
        instructions::admin::init_config(ctx, params)
    }

    pub fn update_config(ctx: Context<UpdateConfig>, params: ConfigParams) -> Result<()> {
        instructions::admin::update_config(ctx, params)
    }

    pub fn set_paused(ctx: Context<UpdateConfig>, paused: bool) -> Result<()> {
        instructions::admin::set_paused(ctx, paused)
    }

    pub fn init_desk(ctx: Context<InitDesk>, name: [u8; 32]) -> Result<()> {
        instructions::desk::init_desk(ctx, name)
    }

    pub fn publish_call(ctx: Context<PublishCall>, args: PublishCallArgs) -> Result<()> {
        instructions::publish::publish_call(ctx, args)
    }

    pub fn unlock(ctx: Context<UnlockCall>) -> Result<()> {
        instructions::unlock::unlock(ctx, false)
    }

    /// x402 bridge: the configured relayer pays on behalf of `beneficiary`.
    pub fn unlock_for(ctx: Context<UnlockCall>) -> Result<()> {
        instructions::unlock::unlock(ctx, true)
    }

    pub fn reveal(
        ctx: Context<Reveal>,
        outcome: u8,
        salt: [u8; 32],
        reasoning_sha256: [u8; 32],
    ) -> Result<()> {
        instructions::reveal::reveal(ctx, outcome, salt, reasoning_sha256)
    }

    pub fn observe_resolution(ctx: Context<ObserveResolution>) -> Result<()> {
        instructions::settle::observe_resolution(ctx)
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        instructions::settle::settle(ctx)
    }

    pub fn claim_desk(ctx: Context<ClaimDesk>) -> Result<()> {
        instructions::claim::claim_desk(ctx)
    }

    pub fn claim_unlocker(ctx: Context<ClaimUnlocker>) -> Result<()> {
        instructions::claim::claim_unlocker(ctx)
    }

    pub fn init_backup(ctx: Context<InitBackup>, nonce: [u8; 24]) -> Result<()> {
        instructions::backup::init_backup(ctx, nonce)
    }

    pub fn write_backup(ctx: Context<WriteBackup>, offset: u32, data: Vec<u8>) -> Result<()> {
        instructions::backup::write_backup(ctx, offset, data)
    }

    /// The web view copy (["view", call]); written with write_backup, closed with close_backup.
    pub fn init_view(ctx: Context<InitView>, nonce: [u8; 24]) -> Result<()> {
        instructions::backup::init_view(ctx, nonce)
    }

    /// Permanent public record of a call: the pm-AMM line at publish (before lock).
    pub fn init_record(ctx: Context<InitRecord>, args: RecordArgs) -> Result<()> {
        instructions::record::init_record(ctx, args)
    }

    /// Copies the settled outcome into the record; permissionless; before close_call.
    pub fn finalize_record(ctx: Context<FinalizeRecord>) -> Result<()> {
        instructions::record::finalize_record(ctx)
    }

    pub fn close_backup(ctx: Context<CloseBackup>) -> Result<()> {
        instructions::backup::close_backup(ctx)
    }

    pub fn close_call(ctx: Context<CloseCall>) -> Result<()> {
        instructions::claim::close_call(ctx)
    }
}
