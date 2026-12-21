//! Checked arithmetic for balances, totals and fee splits.
//!
//! Every write to a balance or running total (`Post::tip_total`,
//! `Pool::balance`, `ModeratorBond::amount`, appeal vote weights, vote and
//! like counters) goes through these helpers instead of bare `+`/`-`/`*`.
//! They return `Err(ContractError::MathOverflow)` rather than wrapping or
//! aborting, and [`raise`] turns that into the typed contract error
//! `Error(Contract, #143)` at the entry point.

use soroban_sdk::Env;

use crate::errors::ContractError;

/// Denominator for basis-point arithmetic (100% = 10_000 bps).
pub const BPS_DENOMINATOR: u32 = 10_000;

/// `a + b`, or [`ContractError::MathOverflow`].
pub fn add(a: i128, b: i128) -> Result<i128, ContractError> {
    a.checked_add(b).ok_or(ContractError::MathOverflow)
}

/// `a - b`, or [`ContractError::MathOverflow`].
pub fn sub(a: i128, b: i128) -> Result<i128, ContractError> {
    a.checked_sub(b).ok_or(ContractError::MathOverflow)
}

/// `a + b` for `u32` counters, or [`ContractError::MathOverflow`].
pub fn add_u32(a: u32, b: u32) -> Result<u32, ContractError> {
    a.checked_add(b).ok_or(ContractError::MathOverflow)
}

/// `a - b` for `u32` counters, or [`ContractError::MathOverflow`] on underflow.
pub fn sub_u32(a: u32, b: u32) -> Result<u32, ContractError> {
    a.checked_sub(b).ok_or(ContractError::MathOverflow)
}

/// `a + b` for `u64` counters, or [`ContractError::MathOverflow`].
pub fn add_u64(a: u64, b: u64) -> Result<u64, ContractError> {
    a.checked_add(b).ok_or(ContractError::MathOverflow)
}

/// `a - b` for `u64` counters, or [`ContractError::MathOverflow`] on underflow.
pub fn sub_u64(a: u64, b: u64) -> Result<u64, ContractError> {
    a.checked_sub(b).ok_or(ContractError::MathOverflow)
}

/// `amount * bps / 10_000`, rounded toward zero, without ever forming the
/// full `amount * bps` product (which overflows `i128` for large amounts).
///
/// The amount is split into `amount / 10_000` and `amount % 10_000`; with
/// `bps <= 10_000` neither partial product can overflow. A `bps` above
/// 10_000 is rejected with [`ContractError::InvalidBps`].
pub fn bps_of(amount: i128, bps: u32) -> Result<i128, ContractError> {
    if bps > BPS_DENOMINATOR {
        return Err(ContractError::InvalidBps);
    }
    let bps = bps as i128;
    let denom = BPS_DENOMINATOR as i128;
    let whole = (amount / denom)
        .checked_mul(bps)
        .ok_or(ContractError::MathOverflow)?;
    let part = (amount % denom)
        .checked_mul(bps)
        .ok_or(ContractError::MathOverflow)?
        / denom;
    add(whole, part)
}

/// Split `amount` into `(fee, remainder)` for a fee of `fee_bps`.
/// `fee + remainder == amount` always holds.
pub fn split_fee(amount: i128, fee_bps: u32) -> Result<(i128, i128), ContractError> {
    let fee = bps_of(amount, fee_bps)?;
    Ok((fee, sub(amount, fee)?))
}

/// Unwrap a checked result inside an entry point, aborting the invocation
/// with the typed contract error on failure.
pub fn raise<T>(env: &Env, result: Result<T, ContractError>) -> T {
    match result {
        Ok(value) => value,
        Err(err) => env.panic_with_error(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn add_accepts_exact_max() {
        assert_eq!(add(i128::MAX - 1, 1), Ok(i128::MAX));
        assert_eq!(add(0, i128::MAX), Ok(i128::MAX));
    }

    #[test]
    fn add_rejects_max_plus_one() {
        assert_eq!(add(i128::MAX, 1), Err(ContractError::MathOverflow));
        assert_eq!(add(1, i128::MAX), Err(ContractError::MathOverflow));
        assert_eq!(add(i128::MAX, i128::MAX), Err(ContractError::MathOverflow));
    }

    #[test]
    fn sub_rejects_min_minus_one() {
        assert_eq!(sub(i128::MIN + 1, 1), Ok(i128::MIN));
        assert_eq!(sub(i128::MIN, 1), Err(ContractError::MathOverflow));
        assert_eq!(sub(0, i128::MIN), Err(ContractError::MathOverflow));
    }

    #[test]
    fn u32_counters_reject_wrap() {
        assert_eq!(add_u32(u32::MAX - 1, 1), Ok(u32::MAX));
        assert_eq!(add_u32(u32::MAX, 1), Err(ContractError::MathOverflow));
        assert_eq!(sub_u32(0, 1), Err(ContractError::MathOverflow));
        assert_eq!(sub_u32(1, 1), Ok(0));
        assert_eq!(add_u64(u64::MAX, 1), Err(ContractError::MathOverflow));
        assert_eq!(sub_u64(0, 1), Err(ContractError::MathOverflow));
    }

    #[test]
    fn bps_of_matches_naive_formula_for_small_amounts() {
        for amount in [0i128, 1, 9_999, 10_000, 10_001, 123_456_789] {
            for bps in [0u32, 1, 250, 5_000, 9_999, 10_000] {
                assert_eq!(bps_of(amount, bps), Ok(amount * bps as i128 / 10_000));
            }
        }
    }

    #[test]
    fn bps_of_does_not_overflow_at_i128_max() {
        // The naive `amount * bps` would overflow here.
        assert_eq!(bps_of(i128::MAX, 10_000), Ok(i128::MAX));
        assert_eq!(bps_of(i128::MAX, 0), Ok(0));
        assert!(bps_of(i128::MAX, 5_000).is_ok());
    }

    #[test]
    fn bps_of_rejects_more_than_100_percent() {
        assert_eq!(bps_of(1_000, 10_001), Err(ContractError::InvalidBps));
    }

    #[test]
    fn split_fee_conserves_amount() {
        for amount in [1i128, 7, 10_000, 1_000_000_007, i128::MAX] {
            for bps in [0u32, 1, 30, 10_000] {
                let (fee, rest) = split_fee(amount, bps).unwrap();
                assert_eq!(fee + rest, amount);
                assert!(fee >= 0 && rest >= 0);
            }
        }
    }
}
