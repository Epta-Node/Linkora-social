//! Boundary tests for checked balance/total arithmetic (issue #2022).
//!
//! Each test drives a stored total to the edge of `i128` and checks that the
//! next addition is rejected with the typed `ContractError::MathOverflow`
//! (code 143) instead of wrapping or aborting with an untyped panic, and
//! that the boundary value itself is still accepted.

use super::super::test::*;
use crate::{ContractError, LinkoraContractClient, Pool, Post, StorageKey};
use soroban_sdk::{
    symbol_short,
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, String,
};

fn token(env: &Env) -> Address {
    env.register_stellar_asset_contract_v2(Address::generate(env))
        .address()
}

fn set_tip_total(env: &Env, contract: &Address, post_id: u64, tip_total: i128) {
    env.as_contract(contract, || {
        let key = StorageKey::Post(post_id);
        let mut post: Post = env.storage().persistent().get(&key).unwrap();
        post.tip_total = tip_total;
        env.storage().persistent().set(&key, &post);
    });
}

fn set_pool_balance(env: &Env, contract: &Address, pool_id: &soroban_sdk::Symbol, balance: i128) {
    env.as_contract(contract, || {
        let key = StorageKey::Pool(pool_id.clone());
        let mut pool: Pool = env.storage().persistent().get(&key).unwrap();
        pool.balance = balance;
        env.storage().persistent().set(&key, &pool);
    });
}

/// A post by a fresh author plus a funded tipper, with a 0% protocol fee.
fn tip_world(env: &Env) -> (LinkoraContractClient<'_>, u64, Address, Address) {
    let (client, _, _) = setup_contract(env);
    let author = Address::generate(env);
    let tipper = Address::generate(env);
    let token = token(env);
    StellarAssetClient::new(env, &token).mint(&tipper, &1_000_000);
    let post_id = client.create_post(&author, &String::from_str(env, "boundary"));
    (client, post_id, tipper, token)
}

#[test]
fn tip_total_may_reach_exactly_i128_max() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, post_id, tipper, token) = tip_world(&env);
    set_tip_total(&env, &client.address, post_id, i128::MAX - 1_000);

    client.tip(&tipper, &post_id, &token, &1_000);

    assert_eq!(client.get_post(&post_id).unwrap().tip_total, i128::MAX);
}

#[test]
fn tip_past_i128_max_is_rejected_with_math_overflow() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, post_id, tipper, token) = tip_world(&env);
    set_tip_total(&env, &client.address, post_id, i128::MAX - 999);

    let result = client.try_tip(&tipper, &post_id, &token, &1_000);

    assert_eq!(result, Err(Ok(ContractError::MathOverflow.into())));
    // Rejected atomically: the total and the tipper's balance are unchanged.
    assert_eq!(
        client.get_post(&post_id).unwrap().tip_total,
        i128::MAX - 999
    );
    assert_eq!(TokenClient::new(&env, &token).balance(&tipper), 1_000_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #143)")]
fn tip_at_i128_max_panics_with_typed_error_code() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, post_id, tipper, token) = tip_world(&env);
    set_tip_total(&env, &client.address, post_id, i128::MAX);

    client.tip(&tipper, &post_id, &token, &1);
}

#[test]
fn tip_fee_split_does_not_overflow_for_max_protocol_amount() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, treasury) = setup_contract(&env);
    client.set_fee(&admin, &250);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);
    let token = token(&env);
    let amount = crate::validation::MAX_PROTOCOL_AMOUNT;
    StellarAssetClient::new(&env, &token).mint(&tipper, &amount);
    let post_id = client.create_post(&author, &String::from_str(&env, "big tip"));

    client.tip(&tipper, &post_id, &token, &amount);

    let fee = amount / 10_000 * 250;
    let token_client = TokenClient::new(&env, &token);
    assert_eq!(token_client.balance(&treasury), fee);
    assert_eq!(token_client.balance(&author), amount - fee);
    assert_eq!(client.get_post(&post_id).unwrap().tip_total, amount - fee);
}

fn pool_world(
    env: &Env,
) -> (
    LinkoraContractClient<'_>,
    soroban_sdk::Symbol,
    Address,
    Address,
) {
    let (client, admin, _) = setup_contract(env);
    let depositor = Address::generate(env);
    let token = token(env);
    StellarAssetClient::new(env, &token).mint(&depositor, &1_000_000);
    let pool_id = symbol_short!("edge");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![env, Address::generate(env)],
        &1,
    );
    (client, pool_id, depositor, token)
}

#[test]
fn pool_balance_may_reach_exactly_i128_max() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, depositor, token) = pool_world(&env);
    set_pool_balance(&env, &client.address, &pool_id, i128::MAX - 500);

    client.pool_deposit(&depositor, &pool_id, &token, &500);

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, i128::MAX);
}

#[test]
fn pool_deposit_past_i128_max_is_rejected_with_math_overflow() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, depositor, token) = pool_world(&env);
    set_pool_balance(&env, &client.address, &pool_id, i128::MAX - 499);

    let result = client.try_pool_deposit(&depositor, &pool_id, &token, &500);

    assert_eq!(result, Err(Ok(ContractError::MathOverflow.into())));
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, i128::MAX - 499);
    assert_eq!(
        TokenClient::new(&env, &token).balance(&depositor),
        1_000_000
    );
}
