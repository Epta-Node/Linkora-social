#![cfg(test)]

use linkora_contracts::{
    ContractError, LinkoraContract, LinkoraContractClient, MAX_PROTOCOL_AMOUNT,
};
use proptest::{prelude::*, test_runner::TestCaseError};
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

// Property-based tests for tip and token transfer invariants
// These verify that fee calculations and balances remain consistent
// under arbitrary tip amounts and fee configurations.

/// Drive the real `tip` entry point with `amount`/`fee_bps` and assert the
/// issue #1976 contract: amounts outside `1..=MAX_PROTOCOL_AMOUNT` are
/// rejected with the typed `ContractError::InvalidAmount` (never a
/// non-descriptive panic, including at `i128::MIN`/`i128::MAX`), and valid
/// amounts settle with exact balance conservation. The same property is
/// fuzzed with libFuzzer by `packages/contracts/fuzz` (`tip_amount` target);
/// this proptest keeps it covered on stable in `cargo test`.
fn check_tip_amount(amount: i128, fee_bps: u32) -> Result<(), TestCaseError> {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);
    client.initialize(&admin, &treasury, &fee_bps);

    let token = env
        .register_stellar_asset_contract_v2(tipper.clone())
        .address();
    let post_id = client.create_post(&author, &String::from_str(&env, "fuzz tip amount"));

    let valid = amount > 0 && amount <= MAX_PROTOCOL_AMOUNT;
    if valid {
        StellarAssetClient::new(&env, &token).mint(&tipper, &amount);
    }

    match client.try_tip(&tipper, &post_id, &token, &amount) {
        Ok(Ok(())) => {
            prop_assert!(valid, "tip of invalid amount {} succeeded", amount);
            let token_client = TokenClient::new(&env, &token);
            let author_balance = token_client.balance(&author);
            prop_assert_eq!(author_balance + token_client.balance(&treasury), amount);
            prop_assert_eq!(token_client.balance(&tipper), 0);
            prop_assert_eq!(client.get_post(&post_id).unwrap().tip_total, author_balance);
        }
        Err(Ok(error)) => {
            prop_assert!(!valid, "valid tip of {} was rejected", amount);
            prop_assert_eq!(error, ContractError::InvalidAmount.into());
        }
        other => {
            return Err(TestCaseError::fail(format!(
                "tip of {amount} (fee {fee_bps} bps) produced a non-descriptive \
                 failure instead of a typed contract error: {other:?}"
            )));
        }
    }
    Ok(())
}

/// Amounts biased toward the validation boundaries, plus the full `i128`
/// range so overflow-adjacent values are exercised.
fn tip_amount_strategy() -> impl Strategy<Value = i128> {
    prop_oneof![
        3 => any::<i128>(),
        1 => prop::sample::select(vec![
            i128::MIN,
            i128::MIN + 1,
            -1,
            0,
            1,
            MAX_PROTOCOL_AMOUNT - 1,
            MAX_PROTOCOL_AMOUNT,
            MAX_PROTOCOL_AMOUNT + 1,
            i128::MAX - 1,
            i128::MAX,
        ]),
        1 => 1..=MAX_PROTOCOL_AMOUNT,
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn prop_tip_rejects_invalid_amounts_with_typed_error(
        amount in tip_amount_strategy(),
        fee_bps in 0u32..=10_000,
    ) {
        check_tip_amount(amount, fee_bps)?;
    }
}

#[test]
fn tip_amount_boundaries_are_typed_errors_not_panics() {
    // Acceptance criteria for issue #1976, deterministically.
    for amount in [0, -1, i128::MIN, MAX_PROTOCOL_AMOUNT + 1, i128::MAX] {
        check_tip_amount(amount, 250).unwrap();
    }
    for amount in [1, MAX_PROTOCOL_AMOUNT] {
        check_tip_amount(amount, 250).unwrap();
        check_tip_amount(amount, 10_000).unwrap();
    }
}

proptest! {
    #[test]
    fn prop_tip_amount_split_correctly(
        amount in 1i128..1_000_000_000,
        fee_bps in 0u32..10001,
    ) {
        // Verify that amount = author_amount + fee_amount
        // fee_amount = (amount / 10_000) * fee_bps + (amount % 10_000) * fee_bps / 10_000

        let fee_amount = (amount / 10_000) * fee_bps as i128
            + (amount % 10_000) * fee_bps as i128 / 10_000;
        let author_amount = amount - fee_amount;

        // Amount must split correctly:
        assert_eq!(author_amount + fee_amount, amount,
            "tip split failed: {} + {} != {}", author_amount, fee_amount, amount);

        // Fee must be within expected range
        let max_possible_fee = (amount * fee_bps as i128) / 10_000 + 1;
        assert!(fee_amount <= max_possible_fee,
            "fee {} exceeds max {}", fee_amount, max_possible_fee);
    }

    #[test]
    fn prop_tip_total_reflects_author_amount(
        initial_tips in 0i128..10_000_000,
        new_tip in 1i128..1_000_000_000,
        fee_bps in 0u32..10001,
    ) {
        // tip_total should only accumulate author_amount, not the full tip
        let fee_amount = (new_tip / 10_000) * fee_bps as i128
            + (new_tip % 10_000) * fee_bps as i128 / 10_000;
        let author_amount = new_tip - fee_amount;

        let updated_tip_total = initial_tips + author_amount;

        // Verify no overflow in typical ranges
        assert!(updated_tip_total >= initial_tips,
            "tip_total underflow: {} + {} < {}", initial_tips, author_amount, initial_tips);
    }

    #[test]
    fn prop_zero_fee_means_full_amount_to_author(
        amount in 1i128..1_000_000_000,
    ) {
        let fee_bps = 0u32;
        let fee_amount = (amount / 10_000) * fee_bps as i128
            + (amount % 10_000) * fee_bps as i128 / 10_000;
        let author_amount = amount - fee_amount;

        assert_eq!(author_amount, amount,
            "with zero fee, author should get full amount: {} != {}", author_amount, amount);
    }

    #[test]
    fn prop_max_fee_is_bounded(
        amount in 1i128..1_000_000_000,
    ) {
        // Max fee is 100% (10_000 bps)
        let fee_bps = 10_000u32;
        let fee_amount = (amount / 10_000) * fee_bps as i128
            + (amount % 10_000) * fee_bps as i128 / 10_000;

        // Fee should be roughly equal to amount with max bps, ±1 due to rounding
        assert!(fee_amount >= amount - 1 && fee_amount <= amount + 1,
            "max fee {} should be ~{}", fee_amount, amount);
    }
}
