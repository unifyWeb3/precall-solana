//! Pure, checked arithmetic used by settlement. No floating point.
use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;

use crate::errors::PrecallError;
use crate::state::BPS;

/// sha256(call || outcome || salt || reasoning_sha256)
pub fn commitment(call: &Pubkey, outcome: u8, salt: &[u8; 32], reasoning_sha256: &[u8; 32]) -> [u8; 32] {
    hashv(&[call.as_ref(), &[outcome], salt, reasoning_sha256]).to_bytes()
}

/// Brier score in basis points for a single binary forecast: the desk said its pick happens
/// with probability `confidence_bps`; `hit` is whether it did. 0 = perfect, 10000 = worst.
pub fn brier_bps(confidence_bps: u16, hit: bool) -> u64 {
    let p = u64::from(confidence_bps).min(BPS);
    let diff = if hit { BPS - p } else { p };
    // diff <= 10_000, so diff^2 <= 1e8: no overflow in u64.
    diff * diff / BPS
}

/// How a losing bond is split. Every Unlock on a call pays the same `unlock_price`, so the
/// per-unlocker share is identical and can be fixed at settle.
///
/// - `penalty = bond * penalty_bps / 10_000` always goes to insurance.
/// - The rest is shared pro rata, each share capped at `unlock_price * payout_cap_bps / 10_000`.
/// - Whatever the caps and rounding leave also goes to insurance.
///
/// Returns `(share_per_unlocker, insurance_total)`, with
/// `share_per_unlocker * unlock_count + insurance_total == bond` exactly.
pub fn loss_split(
    bond: u64,
    unlock_price: u64,
    unlock_count: u32,
    penalty_bps: u16,
    payout_cap_bps: u16,
) -> Result<(u64, u64)> {
    let bps = u128::from(BPS);
    let bond128 = u128::from(bond);
    let penalty = bond128
        .checked_mul(u128::from(penalty_bps))
        .ok_or(PrecallError::MathOverflow)?
        / bps;
    let remaining = bond128.checked_sub(penalty).ok_or(PrecallError::MathOverflow)?;
    if unlock_count == 0 {
        return Ok((0, bond));
    }
    let n = u128::from(unlock_count);
    // Pro rata by amount; all amounts are equal, so this is remaining / n (floored).
    let pro_rata = remaining / n;
    let cap = u128::from(unlock_price)
        .checked_mul(u128::from(payout_cap_bps))
        .ok_or(PrecallError::MathOverflow)?
        / bps;
    let share = pro_rata.min(cap);
    let to_unlockers = share.checked_mul(n).ok_or(PrecallError::MathOverflow)?;
    let insurance = bond128.checked_sub(to_unlockers).ok_or(PrecallError::MathOverflow)?;
    Ok((
        u64::try_from(share).map_err(|_| PrecallError::MathOverflow)?,
        u64::try_from(insurance).map_err(|_| PrecallError::MathOverflow)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brier_bounds() {
        assert_eq!(brier_bps(10_000, true), 0);
        assert_eq!(brier_bps(10_000, false), 10_000);
        assert_eq!(brier_bps(6_000, true), 1_600);
        assert_eq!(brier_bps(6_000, false), 3_600);
        assert_eq!(brier_bps(u16::MAX, false), 10_000);
    }

    #[test]
    fn loss_split_conserves_bond_and_keeps_penalty() {
        for &(bond, price, n) in &[
            (1_000_001u64, 333_337u64, 3u32),
            (5_000_000, 1_000_000, 5),
            (5_000_000, 100, 5),
            (7, 1, 3),
            (u64::MAX / 4, 1_000_000, 1_000),
        ] {
            let (share, ins) = loss_split(bond, price, n, 5_000, 10_000).unwrap();
            assert_eq!(share * u64::from(n) + ins, bond);
            assert!(ins >= bond / 2, "insurance keeps at least the 50% penalty");
            assert!(share <= price, "share capped at 1x the unlock price");
        }
        assert_eq!(loss_split(10, 1, 0, 5_000, 10_000).unwrap(), (0, 10));
        // Cap binds: tiny unlock price, big bond.
        assert_eq!(loss_split(1_000_000, 10, 2, 5_000, 10_000).unwrap(), (10, 999_980));
    }

    /// The live devnet config: 20 USDC stake, 1 USDC unlock, penalty 5_000 bps, cap 10_000 bps.
    /// (share per unlocker on top of their refunded unlock, forfeited-stake vault)
    #[test]
    fn loss_split_live_config_n_1_2_3_10_20() {
        const U: u64 = 1_000_000;
        let split = |n: u32| loss_split(20 * U, U, n, 5_000, 10_000).unwrap();
        assert_eq!(split(1), (U, 19 * U));
        assert_eq!(split(2), (U, 18 * U)); // Lazio v Atalanta: 2 unlockers, 2 x 2 USDC out, 18 to the vault
        assert_eq!(split(3), (U, 17 * U));
        assert_eq!(split(10), (U, 10 * U));
        assert_eq!(split(20), (U / 2, 10 * U)); // past 10 unlockers the 50% floor binds
    }

    #[test]
    fn commitment_binds_every_field() {
        let call = Pubkey::new_from_array([1; 32]);
        let base = commitment(&call, 0, &[2; 32], &[3; 32]);
        assert_ne!(base, commitment(&Pubkey::new_from_array([9; 32]), 0, &[2; 32], &[3; 32]));
        assert_ne!(base, commitment(&call, 1, &[2; 32], &[3; 32]));
        assert_ne!(base, commitment(&call, 0, &[4; 32], &[3; 32]));
        assert_ne!(base, commitment(&call, 0, &[2; 32], &[5; 32]));
    }
}
