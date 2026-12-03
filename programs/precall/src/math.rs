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

/// Unlocker refund on a losing call: their payment plus a pro-rata share of the bond.
pub fn loss_refund(amount: u64, bond: u64, total_unlock_paid: u64) -> Result<u64> {
    require!(total_unlock_paid > 0, PrecallError::MathOverflow);
    let share = u128::from(bond)
        .checked_mul(u128::from(amount))
        .ok_or(PrecallError::MathOverflow)?
        / u128::from(total_unlock_paid);
    let share = u64::try_from(share).map_err(|_| PrecallError::MathOverflow)?;
    amount.checked_add(share).ok_or_else(|| error!(PrecallError::MathOverflow))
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
    fn refunds_never_exceed_pool() {
        // three unlockers with odd amounts, odd bond
        let amounts = [333_333u64, 1_000_001, 7];
        let bond = 5_000_003u64;
        let total: u64 = amounts.iter().sum();
        let paid: u64 = amounts.iter().map(|a| loss_refund(*a, bond, total).unwrap()).sum();
        assert!(paid <= total + bond);
        assert!(total + bond - paid < amounts.len() as u64);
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
