//! Read-only view of a PREDICT pm-AMM `GroupMarket` account (multi-outcome market).
//!
//! pm-AMM program: GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y (same id on devnet and mainnet).
//! Layout source: sparkfun-labs/pm-amm @ d5b407b, anchor/programs/pm_amm/src/state.rs L320-350
//! (`GroupMarket`, Borsh-packed). Offsets were checked by decoding 124 live devnet GroupMarket
//! accounts on 2026-12-03 (research/DOSSIER.md section D; research/evidence/).
//!
//! The pm-AMM program is upgradeable, so its layout can change. Every read checks the owner,
//! the 8-byte Anchor discriminator and the exact account size, and fails closed with
//! `PmAmmLayoutChanged` if the discriminator or size differ.
use anchor_lang::prelude::*;

use crate::errors::PrecallError;

/// sha256("account:GroupMarket")[..8]
pub const GROUP_DISCRIMINATOR: [u8; 8] = [64, 120, 105, 242, 92, 182, 3, 113];
/// `GroupMarket::LEN` in pm-AMM (8 discriminator + fields + 28 reserved).
pub const GROUP_LEN: usize = 1188;

const OFF_AUTHORITY: usize = 8; // Pubkey: resolution authority (the group creator)
const OFF_END_TS: usize = 56; // i64: trading end; resolution allowed after it
const OFF_LEG_COUNT: usize = 64; // u8
const OFF_LEGS: usize = 65; // [Pubkey; 32]
const OFF_RESOLVED: usize = 1089; // bool
const OFF_WINNING_LEG: usize = 1090; // u8, 0xFF = none

/// pm-AMM `NO_WINNING_LEG`. A group with `resolved == true` and this leg was CANCELLED.
pub const NO_WINNING_LEG: u8 = u8::MAX;

/// Number of outcomes for a soccer 1X2 market: home, draw, away.
pub const ONE_X_TWO_LEGS: u8 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GroupView {
    pub authority: Pubkey,
    pub end_ts: i64,
    pub leg_count: u8,
    pub legs: [Pubkey; 3],
    pub resolved: bool,
    pub winning_leg: u8,
}

impl GroupView {
    /// `Some(leg)` for a decided match, `None` for a cancelled one. Only valid when `resolved`.
    pub fn outcome(&self) -> Option<u8> {
        (self.winning_leg != NO_WINNING_LEG).then_some(self.winning_leg)
    }
}

fn pubkey_at(data: &[u8], off: usize) -> Result<Pubkey> {
    let bytes: [u8; 32] = data
        .get(off..off + 32)
        .and_then(|s| s.try_into().ok())
        .ok_or(PrecallError::PmAmmLayoutChanged)?;
    Ok(Pubkey::new_from_array(bytes))
}

/// Decode a pm-AMM GroupMarket from raw bytes after checking discriminator and size.
pub fn decode_group(data: &[u8]) -> Result<GroupView> {
    require!(data.len() == GROUP_LEN, PrecallError::PmAmmLayoutChanged);
    require!(data[..8] == GROUP_DISCRIMINATOR, PrecallError::PmAmmLayoutChanged);
    let end_ts = i64::from_le_bytes(
        data[OFF_END_TS..OFF_END_TS + 8]
            .try_into()
            .map_err(|_| PrecallError::PmAmmLayoutChanged)?,
    );
    let resolved = match data[OFF_RESOLVED] {
        0 => false,
        1 => true,
        _ => return err!(PrecallError::PmAmmLayoutChanged),
    };
    Ok(GroupView {
        authority: pubkey_at(data, OFF_AUTHORITY)?,
        end_ts,
        leg_count: data[OFF_LEG_COUNT],
        legs: [
            pubkey_at(data, OFF_LEGS)?,
            pubkey_at(data, OFF_LEGS + 32)?,
            pubkey_at(data, OFF_LEGS + 64)?,
        ],
        resolved,
        winning_leg: data[OFF_WINNING_LEG],
    })
}

/// Read a GroupMarket account owned by `pm_amm_program`.
pub fn read_group(account: &AccountInfo, pm_amm_program: &Pubkey) -> Result<GroupView> {
    require_keys_eq!(*account.owner, *pm_amm_program, PrecallError::WrongMarketOwner);
    let data = account.try_borrow_data()?;
    decode_group(&data)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(resolved: u8, winning: u8) -> Vec<u8> {
        let mut d = vec![0u8; GROUP_LEN];
        d[..8].copy_from_slice(&GROUP_DISCRIMINATOR);
        d[OFF_AUTHORITY..OFF_AUTHORITY + 32].copy_from_slice(&[7u8; 32]);
        d[OFF_END_TS..OFF_END_TS + 8].copy_from_slice(&1_800_000_000i64.to_le_bytes());
        d[OFF_LEG_COUNT] = 3;
        for i in 0..3 {
            d[OFF_LEGS + 32 * i..OFF_LEGS + 32 * (i + 1)].copy_from_slice(&[i as u8 + 1; 32]);
        }
        d[OFF_RESOLVED] = resolved;
        d[OFF_WINNING_LEG] = winning;
        d
    }

    #[test]
    fn decodes_open_group() {
        let g = decode_group(&sample(0, NO_WINNING_LEG)).unwrap();
        assert_eq!(g.authority, Pubkey::new_from_array([7u8; 32]));
        assert_eq!(g.end_ts, 1_800_000_000);
        assert_eq!(g.leg_count, 3);
        assert!(!g.resolved);
    }

    #[test]
    fn cancelled_group_has_no_outcome() {
        let g = decode_group(&sample(1, NO_WINNING_LEG)).unwrap();
        assert!(g.resolved);
        assert_eq!(g.outcome(), None);
    }

    #[test]
    fn decided_group_has_outcome() {
        assert_eq!(decode_group(&sample(1, 2)).unwrap().outcome(), Some(2));
    }

    #[test]
    fn rejects_wrong_size_and_discriminator() {
        let mut short = sample(0, 255);
        short.pop();
        assert!(decode_group(&short).is_err());
        let mut bad = sample(0, 255);
        bad[0] ^= 1;
        assert!(decode_group(&bad).is_err());
    }
}
