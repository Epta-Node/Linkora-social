#![no_main]

//! cargo-fuzz target for tip amount validation (issue #1976).
//!
//! Feeds an arbitrary `i128` amount (and a fee in basis points) into the
//! real `tip` entry point and asserts the contract never aborts with a
//! non-descriptive panic:
//!
//! - amounts outside `1..=MAX_PROTOCOL_AMOUNT` (zero, negative, `i128::MIN`,
//!   `i128::MAX`, ...) are rejected with the typed
//!   `ContractError::InvalidAmount` (`Error(Contract, #125)`);
//! - valid amounts succeed, and the tipper's debit is conserved exactly as
//!   author credit + treasury credit, with `Post.tip_total` accumulating
//!   only the author's share.
//!
//! Input format: either the text form `<amount>:<fee_bps>` (used by the
//! committed corpus seeds) or 17 raw bytes (16 little-endian amount bytes
//! followed by one fee byte, scaled to `0..=10_000` bps).

use libfuzzer_sys::fuzz_target;
use linkora_contracts::{
    ContractError, LinkoraContract, LinkoraContractClient, MAX_PROTOCOL_AMOUNT,
};
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

fn parse_input(data: &[u8]) -> Option<(i128, u32)> {
    if let Ok(text) = core::str::from_utf8(data) {
        if let Some((amount, fee_bps)) = text.trim().split_once(':') {
            if let (Ok(amount), Ok(fee_bps)) =
                (amount.trim().parse::<i128>(), fee_bps.trim().parse::<u32>())
            {
                return Some((amount, fee_bps % 10_001));
            }
        }
    }
    if data.len() < 17 {
        return None;
    }
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&data[..16]);
    let amount = i128::from_le_bytes(bytes);
    let fee_bps = (data[16] as u32 * 10_000) / 255;
    Some((amount, fee_bps))
}

fuzz_target!(|data: &[u8]| {
    let Some((amount, fee_bps)) = parse_input(data) else {
        return;
    };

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
        // Fund the tipper with exactly the tip so a valid amount can settle.
        StellarAssetClient::new(&env, &token).mint(&tipper, &amount);
    }

    match client.try_tip(&tipper, &post_id, &token, &amount) {
        Ok(Ok(())) => {
            assert!(
                valid,
                "tip of invalid amount {amount} (fee {fee_bps} bps) succeeded"
            );
            let token_client = TokenClient::new(&env, &token);
            let author_balance = token_client.balance(&author);
            let treasury_balance = token_client.balance(&treasury);
            assert_eq!(
                author_balance + treasury_balance,
                amount,
                "tip of {amount} (fee {fee_bps} bps) was not conserved"
            );
            assert_eq!(token_client.balance(&tipper), 0);
            assert_eq!(
                client.get_post(&post_id).unwrap().tip_total,
                author_balance,
                "tip_total must accumulate only the author share"
            );
        }
        Err(Ok(error)) => {
            assert!(
                !valid,
                "valid tip of {amount} (fee {fee_bps} bps) was rejected: {error:?}"
            );
            assert_eq!(
                error,
                ContractError::InvalidAmount.into(),
                "tip of {amount} must fail with InvalidAmount, not {error:?}"
            );
        }
        other => {
            panic!(
                "tip of {amount} (fee {fee_bps} bps) produced a non-descriptive \
                 failure instead of a typed contract error: {other:?}"
            );
        }
    }
});
