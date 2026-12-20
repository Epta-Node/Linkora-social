use linkora_contracts::{
    LinkoraContract, LinkoraContractClient, PoolWithdrawalCancelledEvent,
    PoolWithdrawalExecutedEvent, PoolWithdrawalRequestedEvent, WithdrawalRequestStatus,
    DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS,
};
use soroban_sdk::{
    events::Event as _,
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Env, Symbol,
};

fn setup_pool(
    env: &Env,
    initial_deposit: i128,
) -> (
    LinkoraContractClient<'_>,
    Address,
    Symbol,
    Address,
    soroban_sdk::Vec<Address>,
) {
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    let treasury = Address::generate(env);
    client.initialize(&admin, &treasury, &100u32);

    let signer_one = Address::generate(env);
    let signer_two = Address::generate(env);
    let token_admin = Address::generate(env);
    let token_id = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token = token_id.address();

    let depositor = Address::generate(env);
    StellarAssetClient::new(env, &token).mint(&depositor, &initial_deposit);

    let pool_id = symbol_short!("defipool");
    let signers = vec![env, signer_one, signer_two];
    client.create_pool(&admin, &pool_id, &token, &signers, &2u32);
    client.pool_deposit(&depositor, &pool_id, &token, &initial_deposit);

    (client, admin, pool_id, token, signers)
}

#[test]
fn test_request_pool_withdrawal_records_timestamp_and_unlock() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000_000);

    let (client, _admin, pool_id, _token, signers) = setup_pool(&env, 10_000);
    let recipient = Address::generate(&env);

    assert_eq!(
        client.get_pool_withdrawal_timelock(&pool_id),
        DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS
    );

    let req_id = client.request_pool_withdrawal(&signers, &pool_id, &2_500i128, &recipient);
    let expected_event = PoolWithdrawalRequestedEvent {
        version: 1,
        request_id: req_id,
        pool_id: pool_id.clone(),
        recipient: recipient.clone(),
        amount: 2_500,
        requested_at: 1_000_000,
        unlock_at: 1_000_000 + DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    let req = client
        .get_withdrawal_request(&req_id)
        .expect("withdrawal request should exist");

    assert_eq!(req.id, req_id);
    assert_eq!(req.pool_id, pool_id);
    assert_eq!(req.recipient, recipient);
    assert_eq!(req.amount, 2_500);
    assert_eq!(req.requested_at, 1_000_000);
    assert_eq!(
        req.unlock_at,
        1_000_000 + DEFAULT_POOL_WITHDRAWAL_TIMELOCK_SECONDS
    );
    assert_eq!(req.status, WithdrawalRequestStatus::Pending);
}

#[test]
#[should_panic(expected = "withdrawal timelock not elapsed: 2500 seconds remaining")]
fn test_early_execution_fails_with_remaining_lock_time() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 10_000);

    let (client, _admin, pool_id, _token, signers) = setup_pool(&env, 10_000);
    client.set_pool_withdrawal_timelock(&signers, &pool_id, &3_600u64);

    let recipient = Address::generate(&env);
    let req_id = client.request_pool_withdrawal(&signers, &pool_id, &1_000i128, &recipient);

    // Advance 1_100 seconds out of 3_600 -> 2_500 seconds remaining.
    env.ledger().with_mut(|l| l.timestamp = 11_100);
    client.execute_pool_withdrawal(&recipient, &req_id);
}

#[test]
fn test_execute_pool_withdrawal_after_timelock_succeeds_and_transfers_funds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 50_000);

    let (client, _admin, pool_id, token, signers) = setup_pool(&env, 10_000);
    client.set_pool_withdrawal_timelock(&signers, &pool_id, &3_600u64);

    let recipient = Address::generate(&env);
    let req_id = client.request_pool_withdrawal(&signers, &pool_id, &4_000i128, &recipient);

    // Advance exactly to unlock_at.
    env.ledger().with_mut(|l| l.timestamp = 53_600);
    client.execute_pool_withdrawal(&recipient, &req_id);

    let expected_event = PoolWithdrawalExecutedEvent {
        version: 1,
        request_id: req_id,
        pool_id: pool_id.clone(),
        recipient: recipient.clone(),
        amount: 4_000,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    let token_client = TokenClient::new(&env, &token);
    assert_eq!(token_client.balance(&recipient), 4_000);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 6_000);

    let req = client.get_withdrawal_request(&req_id).unwrap();
    assert_eq!(req.status, WithdrawalRequestStatus::Executed);
}

#[test]
fn test_cancel_pending_withdrawal_releases_balance_and_blocks_execution() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 20_000);

    let (client, _admin, pool_id, token, signers) = setup_pool(&env, 5_000);
    client.set_pool_withdrawal_timelock(&signers, &pool_id, &1_000u64);

    let recipient = Address::generate(&env);
    let req_id = client.request_pool_withdrawal(&signers, &pool_id, &4_000i128, &recipient);

    // While pending, another request for 2_000 exceeds available balance (5_000 - 4_000 = 1_000).
    assert!(client
        .try_request_pool_withdrawal(&signers, &pool_id, &2_000i128, &recipient)
        .is_err());

    // Cancel the pending request.
    client.cancel_pool_withdrawal(&signers, &req_id);

    let expected_event = PoolWithdrawalCancelledEvent {
        version: 1,
        request_id: req_id,
        pool_id: pool_id.clone(),
        amount: 4_000,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    let req = client.get_withdrawal_request(&req_id).unwrap();
    assert_eq!(req.status, WithdrawalRequestStatus::Cancelled);

    // Executing a cancelled request fails even after the original timelock elapses.
    env.ledger().with_mut(|l| l.timestamp = 25_000);
    assert!(client
        .try_execute_pool_withdrawal(&recipient, &req_id)
        .is_err());
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 0);

    // Released balance is available again for a new withdrawal request.
    let req_id_2 = client.request_pool_withdrawal(&signers, &pool_id, &5_000i128, &recipient);
    env.ledger().with_mut(|l| l.timestamp = 26_000);
    client.execute_pool_withdrawal(&recipient, &req_id_2);
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 5_000);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 0);
}

#[test]
fn test_double_execute_and_double_cancel_fail() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000);

    let (client, _admin, pool_id, _token, signers) = setup_pool(&env, 10_000);
    client.set_pool_withdrawal_timelock(&signers, &pool_id, &600u64);

    let recipient = Address::generate(&env);
    let req_exec = client.request_pool_withdrawal(&signers, &pool_id, &1_000i128, &recipient);
    let req_cancel = client.request_pool_withdrawal(&signers, &pool_id, &1_000i128, &recipient);

    env.ledger().with_mut(|l| l.timestamp = 1_600);
    client.execute_pool_withdrawal(&recipient, &req_exec);
    assert!(client
        .try_execute_pool_withdrawal(&recipient, &req_exec)
        .is_err());
    assert!(client
        .try_cancel_pool_withdrawal(&signers, &req_exec)
        .is_err());

    client.cancel_pool_withdrawal(&signers, &req_cancel);
    assert!(client
        .try_cancel_pool_withdrawal(&signers, &req_cancel)
        .is_err());
}

#[test]
#[should_panic(expected = "unauthorized")]
fn test_unauthorized_caller_cannot_execute_withdrawal() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000);

    let (client, _admin, pool_id, _token, signers) = setup_pool(&env, 10_000);
    client.set_pool_withdrawal_timelock(&signers, &pool_id, &600u64);

    let recipient = Address::generate(&env);
    let stranger = Address::generate(&env);
    let req_id = client.request_pool_withdrawal(&signers, &pool_id, &1_000i128, &recipient);

    env.ledger().with_mut(|l| l.timestamp = 2_000);
    client.execute_pool_withdrawal(&stranger, &req_id);
}
