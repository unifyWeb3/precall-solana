use anchor_lang::prelude::*;

use crate::errors::PrecallError;
use crate::state::*;

/// Only a desk's authority can create the backup for its own call address (seeds bind the call
/// PDA to the desk and the market group), so nobody can squat the account before publish.
#[derive(Accounts)]
pub struct InitBackup<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [DESK_SEED, authority.key().as_ref()], bump = desk.bump, has_one = authority)]
    pub desk: Account<'info, Desk>,
    /// CHECK: only the address matters; it may not exist yet (backup is written before publish).
    pub market_group: UncheckedAccount<'info>,
    /// CHECK: address checked by seeds; may not exist yet.
    #[account(seeds = [CALL_SEED, desk.key().as_ref(), market_group.key().as_ref()], bump)]
    pub call: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        space = RevealBackup::SPACE,
        seeds = [BACKUP_SEED, call.key().as_ref()],
        bump
    )]
    pub backup: AccountLoader<'info, RevealBackup>,
    pub system_program: Program<'info, System>,
}

pub fn init_backup(ctx: Context<InitBackup>, nonce: [u8; BACKUP_NONCE_LEN]) -> Result<()> {
    let mut b = ctx.accounts.backup.load_init()?;
    b.call = ctx.accounts.call.key();
    b.authority = ctx.accounts.authority.key();
    b.nonce = nonce;
    b.bump = ctx.bumps.backup;
    Ok(())
}

/// Same binding as InitBackup, at ["view", call]: the copy sealed under the web view key.
#[derive(Accounts)]
pub struct InitView<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [DESK_SEED, authority.key().as_ref()], bump = desk.bump, has_one = authority)]
    pub desk: Account<'info, Desk>,
    /// CHECK: only the address matters; it may not exist yet.
    pub market_group: UncheckedAccount<'info>,
    /// CHECK: address checked by seeds; may not exist yet.
    #[account(seeds = [CALL_SEED, desk.key().as_ref(), market_group.key().as_ref()], bump)]
    pub call: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        space = RevealBackup::SPACE,
        seeds = [VIEW_SEED, call.key().as_ref()],
        bump
    )]
    pub view: AccountLoader<'info, RevealBackup>,
    pub system_program: Program<'info, System>,
}

pub fn init_view(ctx: Context<InitView>, nonce: [u8; BACKUP_NONCE_LEN]) -> Result<()> {
    let mut b = ctx.accounts.view.load_init()?;
    b.call = ctx.accounts.call.key();
    b.authority = ctx.accounts.authority.key();
    b.nonce = nonce;
    b.bump = ctx.bumps.view;
    Ok(())
}

#[derive(Accounts)]
pub struct WriteBackup<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ PrecallError::NotBackupAuthority)]
    pub backup: AccountLoader<'info, RevealBackup>,
}

/// Writes one chunk of ciphertext (a transaction holds ~1 KB, the ciphertext is 8 KiB).
pub fn write_backup(ctx: Context<WriteBackup>, offset: u32, data: Vec<u8>) -> Result<()> {
    let mut b = ctx.accounts.backup.load_mut()?;
    let start = offset as usize;
    let end = start.checked_add(data.len()).ok_or(PrecallError::MathOverflow)?;
    require!(!data.is_empty() && end <= BACKUP_CIPHERTEXT_LEN, PrecallError::BackupOutOfRange);
    b.ciphertext[start..end].copy_from_slice(&data);
    Ok(())
}

#[derive(Accounts)]
pub struct CloseBackup<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ PrecallError::NotBackupAuthority, has_one = call, close = authority)]
    pub backup: AccountLoader<'info, RevealBackup>,
    /// CHECK: either closed / never created (no data), or a Call owned by this program that is settled.
    pub call: UncheckedAccount<'info>,
}

/// Returns the rent once the secret is no longer needed: the call is settled, closed, or was
/// never published.
pub fn close_backup(ctx: Context<CloseBackup>) -> Result<()> {
    let info = ctx.accounts.call.to_account_info();
    if info.data_is_empty() {
        return Ok(());
    }
    require_keys_eq!(*info.owner, crate::ID, PrecallError::BackupCallNotSettled);
    let data = info.try_borrow_data()?;
    let call = Call::try_deserialize(&mut &data[..])?;
    require!(call.is_settled(), PrecallError::BackupCallNotSettled);
    Ok(())
}
