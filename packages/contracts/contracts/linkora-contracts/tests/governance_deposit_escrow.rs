use linkora_contracts::{
    GovDepositRefundedEvent, GovParameter, GovStatus, LinkoraContract, LinkoraContractClient,
    ProposalMetadata,
};
use soroban_sdk::{
    events::Event as _,
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Env, String as SdkString,
};

fn no_metadata(env: &Env) -> ProposalMetadata {
    ProposalMetadata {
        title: SdkString::from_str(env, ""),
        description: SdkString::from_str(env, ""),
        rationale: SdkString::from_str(env, ""),
    }
}

fn setup_gov_with_deposit(
    env: &Env,
    deposit_amount: i128,
    expiry_ledgers: u32,
) -> (LinkoraContractClient<'_>, Address, Address, Address) {
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    let treasury = Address::generate(env);
    client.initialize(&admin, &treasury, &100u32);

    client.gov_init_config(&admin, &60u32, &10u32, &10u32, &0u32, &30u32);
    if expiry_ledgers > 0 {
        client.gov_set_expiry_ledgers(&admin, &expiry_ledgers);
    }

    let token_admin = Address::generate(env);
    let token_id = env.register_stellar_asset_contract_v2(token_admin);
    let token = token_id.address();
    client.gov_set_deposit_config(&admin, &token, &deposit_amount);

    let proposer = Address::generate(env);
    StellarAssetClient::new(env, &token).mint(&proposer, &(deposit_amount * 5));

    (client, admin, token, proposer)
}

#[test]
fn test_deposit_is_locked_while_proposal_is_active() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, token, proposer) = setup_gov_with_deposit(&env, 500, 0);
    let token_client = TokenClient::new(&env, &token);
    let initial_balance = token_client.balance(&proposer);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &250u64,
        &None,
        &no_metadata(&env),
    );

    // Deposit transferred from proposer to contract and recorded in storage.
    assert_eq!(token_client.balance(&proposer), initial_balance - 500);
    assert_eq!(token_client.balance(&client.address), 500);
    let deposit = client
        .gov_get_proposal_deposit(&proposal_id)
        .expect("deposit record must exist");
    assert_eq!(deposit.amount, 500);
    assert!(!deposit.refunded);

    // Claiming refund while proposal is still active must fail.
    assert!(client
        .try_gov_claim_deposit_refund(&proposer, &proposal_id)
        .is_err());
    assert_eq!(token_client.balance(&proposer), initial_balance - 500);
}

#[test]
fn test_deposit_refund_on_accept_and_double_refund_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, token, proposer) = setup_gov_with_deposit(&env, 1_000, 0);
    let token_client = TokenClient::new(&env, &token);
    let initial_balance = token_client.balance(&proposer);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &250u64,
        &None,
        &no_metadata(&env),
    );

    let voter_one = Address::generate(&env);
    let voter_two = Address::generate(&env);
    client.gov_vote(&voter_one, &proposal_id, &true);
    client.gov_vote(&voter_two, &proposal_id, &true);

    // Advance past vote window (10) + timelock (10) and execute.
    env.ledger().with_mut(|l| l.sequence_number += 20);
    client.gov_execute(&proposal_id);
    assert_eq!(
        client.gov_get_proposal(&proposal_id).status,
        GovStatus::Executed
    );

    // Claim refund succeeds exactly once.
    let refunded = client.gov_claim_deposit_refund(&proposer, &proposal_id);
    assert_eq!(refunded, 1_000);

    // Refund event was emitted.
    let expected_event = GovDepositRefundedEvent {
        version: 1,
        proposal_id,
        proposer: proposer.clone(),
        token,
        amount: 1_000,
        status: GovStatus::Executed,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    assert_eq!(token_client.balance(&proposer), initial_balance);
    assert!(
        client
            .gov_get_proposal_deposit(&proposal_id)
            .unwrap()
            .refunded
    );

    // Double refund attempt fails.
    assert!(client
        .try_gov_claim_deposit_refund(&proposer, &proposal_id)
        .is_err());
}

#[test]
fn test_deposit_refund_on_reject_and_double_refund_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, token, proposer) = setup_gov_with_deposit(&env, 750, 0);
    let token_client = TokenClient::new(&env, &token);
    let initial_balance = token_client.balance(&proposer);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &300u64,
        &None,
        &no_metadata(&env),
    );

    // Majority votes against -> fails 60% quorum.
    let voter_for = Address::generate(&env);
    let voter_against_1 = Address::generate(&env);
    let voter_against_2 = Address::generate(&env);
    client.gov_vote(&voter_for, &proposal_id, &true);
    client.gov_vote(&voter_against_1, &proposal_id, &false);
    client.gov_vote(&voter_against_2, &proposal_id, &false);

    // Closing while vote window is still open fails.
    assert!(client.try_gov_close_proposal(&proposal_id).is_err());

    // Advance past vote window (10) and close rejected proposal.
    env.ledger().with_mut(|l| l.sequence_number += 11);
    let closed_status = client.gov_close_proposal(&proposal_id);
    assert_eq!(closed_status, GovStatus::Failed);
    assert_eq!(
        client.gov_get_proposal(&proposal_id).status,
        GovStatus::Failed
    );

    // Claim refund succeeds and emits event.
    let refunded = client.gov_claim_deposit_refund(&proposer, &proposal_id);
    assert_eq!(refunded, 750);

    let expected_event = GovDepositRefundedEvent {
        version: 1,
        proposal_id,
        proposer: proposer.clone(),
        token,
        amount: 750,
        status: GovStatus::Failed,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    assert_eq!(token_client.balance(&proposer), initial_balance);

    // Double refund attempt fails.
    assert!(client
        .try_gov_claim_deposit_refund(&proposer, &proposal_id)
        .is_err());
}

#[test]
fn test_deposit_refund_on_expiry_and_double_refund_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, token, proposer) = setup_gov_with_deposit(&env, 600, 30);
    let token_client = TokenClient::new(&env, &token);
    let initial_balance = token_client.balance(&proposer);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &200u64,
        &None,
        &no_metadata(&env),
    );

    // Proposal passes voting, but is never executed before expiry_ledgers (30).
    let voter = Address::generate(&env);
    client.gov_vote(&voter, &proposal_id, &true);

    // Advance past expiry_ledgers.
    env.ledger().with_mut(|l| l.sequence_number += 30);
    let closed_status = client.gov_close_proposal(&proposal_id);
    assert_eq!(closed_status, GovStatus::Expired);
    assert_eq!(
        client.gov_get_proposal(&proposal_id).status,
        GovStatus::Expired
    );

    // Claim refund succeeds and emits event.
    let refunded = client.gov_claim_deposit_refund(&proposer, &proposal_id);
    assert_eq!(refunded, 600);

    let expected_event = GovDepositRefundedEvent {
        version: 1,
        proposal_id,
        proposer: proposer.clone(),
        token,
        amount: 600,
        status: GovStatus::Expired,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    assert_eq!(token_client.balance(&proposer), initial_balance);

    // Double refund attempt fails.
    assert!(client
        .try_gov_claim_deposit_refund(&proposer, &proposal_id)
        .is_err());
}

#[test]
fn test_deposit_refund_on_withdrawal_and_double_refund_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, token, proposer) = setup_gov_with_deposit(&env, 400, 0);
    let token_client = TokenClient::new(&env, &token);
    let initial_balance = token_client.balance(&proposer);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &150u64,
        &None,
        &no_metadata(&env),
    );
    assert_eq!(token_client.balance(&proposer), initial_balance - 400);

    // Proposer withdraws while active -> immediately refunded and marked Withdrawn.
    client.gov_withdraw_proposal(&proposer, &proposal_id);

    let expected_event = GovDepositRefundedEvent {
        version: 1,
        proposal_id,
        proposer: proposer.clone(),
        token,
        amount: 400,
        status: GovStatus::Withdrawn,
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|e| *e == expected_event));

    assert_eq!(
        client.gov_get_proposal(&proposal_id).status,
        GovStatus::Withdrawn
    );
    assert_eq!(token_client.balance(&proposer), initial_balance);
    assert!(
        client
            .gov_get_proposal_deposit(&proposal_id)
            .unwrap()
            .refunded
    );

    // Subsequent claim fails as double refund.
    assert!(client
        .try_gov_claim_deposit_refund(&proposer, &proposal_id)
        .is_err());
}

#[test]
fn test_deposit_refund_on_veto_and_unauthorized_claim_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, token, proposer) = setup_gov_with_deposit(&env, 800, 0);
    let token_client = TokenClient::new(&env, &token);
    let initial_balance = token_client.balance(&proposer);

    let signer_one = Address::generate(&env);
    let signer_two = Address::generate(&env);
    let pool_id = symbol_short!("vetopool");
    let signers = vec![&env, signer_one, signer_two];
    client.create_pool(&admin, &pool_id, &token, &signers, &2u32);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &350u64,
        &None,
        &no_metadata(&env),
    );
    let voter = Address::generate(&env);
    client.gov_vote(&voter, &proposal_id, &true);

    // Veto during time-lock window.
    env.ledger().with_mut(|l| l.sequence_number += 10);
    client.gov_veto(&signers, &pool_id, &proposal_id);
    assert_eq!(
        client.gov_get_proposal(&proposal_id).status,
        GovStatus::Vetoed
    );

    // Another user cannot claim the proposer's deposit.
    let attacker = Address::generate(&env);
    assert!(client
        .try_gov_claim_deposit_refund(&attacker, &proposal_id)
        .is_err());

    // Proposer claims once, second claim fails.
    assert_eq!(
        client.gov_claim_deposit_refund(&proposer, &proposal_id),
        800
    );
    assert_eq!(token_client.balance(&proposer), initial_balance);
    assert!(client
        .try_gov_claim_deposit_refund(&proposer, &proposal_id)
        .is_err());
}
