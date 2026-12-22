// Issue #2012: single getter returning every governance configuration value.

use super::super::test::*;
use crate::{
    GovConfig, GovParameter, GovSettings, GovStatus, LinkoraContract, LinkoraContractClient,
    ProposalMetadata, StorageKey, FEE_BPS, MODERATION_SLASH_BPS, TIP_COOLDOWN_LEDGERS,
    TIP_COOLDOWN_WINDOW, TREASURY,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, Env, String,
};

/// The values as stored, read straight from contract storage rather than
/// through any getter.
struct StoredSettings {
    gov: Option<GovConfig>,
    fee_bps: Option<u32>,
    treasury: Option<Address>,
    tip_cooldown_window: Option<u32>,
    moderation_slash_bps: Option<u32>,
}

fn read_storage(env: &Env, client: &LinkoraContractClient) -> StoredSettings {
    env.as_contract(&client.address, || StoredSettings {
        gov: env.storage().persistent().get(&StorageKey::GovConfig),
        fee_bps: env.storage().instance().get(&FEE_BPS),
        treasury: env.storage().instance().get(&TREASURY),
        tip_cooldown_window: env.storage().instance().get(&TIP_COOLDOWN_WINDOW),
        moderation_slash_bps: env.storage().instance().get(&MODERATION_SLASH_BPS),
    })
}

fn assert_gov_config_eq(actual: &GovConfig, expected: &GovConfig) {
    assert_eq!(actual.quorum, expected.quorum);
    assert_eq!(actual.time_lock_ledgers, expected.time_lock_ledgers);
    assert_eq!(actual.vote_window_ledgers, expected.vote_window_ledgers);
    assert_eq!(actual.quorum_decay_rate_bps, expected.quorum_decay_rate_bps);
    assert_eq!(actual.quorum_floor, expected.quorum_floor);
    assert_eq!(
        actual.proposal_expiry_ledgers,
        expected.proposal_expiry_ledgers
    );
}

/// Asserts the combined getter matches raw storage field by field, and that
/// every individual getter still returns the same value.
fn assert_matches_storage_and_getters(env: &Env, client: &LinkoraContractClient) -> GovSettings {
    let settings = client.gov_get_all_config();
    let stored = read_storage(env, client);

    assert_eq!(settings.gov_configured, stored.gov.is_some());
    if let Some(expected) = &stored.gov {
        assert_gov_config_eq(&settings.gov, expected);
        assert_gov_config_eq(&client.gov_get_config(), expected);
    }
    assert_eq!(settings.fee_bps, stored.fee_bps.unwrap());
    assert_eq!(settings.treasury, stored.treasury);
    assert_eq!(
        settings.tip_cooldown_window,
        stored.tip_cooldown_window.unwrap()
    );
    assert_eq!(
        settings.moderation_slash_bps,
        stored.moderation_slash_bps.unwrap()
    );

    assert_eq!(settings.fee_bps, client.get_fee_bps());
    assert_eq!(settings.treasury, client.get_treasury());
    assert_eq!(
        settings.tip_cooldown_window,
        client.get_tip_cooldown_window()
    );

    settings
}

fn no_metadata(env: &Env) -> ProposalMetadata {
    ProposalMetadata {
        title: String::from_str(env, ""),
        description: String::from_str(env, ""),
        rationale: String::from_str(env, ""),
    }
}

/// Propose, pass (2 for, 1 against) and execute a governance proposal.
fn pass_proposal(
    env: &Env,
    client: &LinkoraContractClient,
    parameter: GovParameter,
    new_value: u64,
    new_address: Option<Address>,
) {
    let proposer = Address::generate(env);
    let id = client.gov_propose(
        &proposer,
        &parameter,
        &new_value,
        &new_address,
        &no_metadata(env),
    );
    client.gov_vote(&Address::generate(env), &id, &true);
    client.gov_vote(&Address::generate(env), &id, &true);
    client.gov_vote(&Address::generate(env), &id, &false);
    let proposal = client.gov_get_proposal(&id);
    env.ledger().with_mut(|li| {
        li.sequence_number += proposal.vote_window_ledgers + proposal.time_lock_ledgers;
    });
    client.gov_execute(&id);
    assert_eq!(client.gov_get_proposal(&id).status, GovStatus::Executed);
}

#[test]
fn test_gov_get_all_config_before_gov_init_returns_defaults() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, treasury) = setup_contract(&env);

    let settings = assert_matches_storage_and_getters(&env, &client);

    // `gov_get_config` panics here; the combined getter reports unconfigured.
    assert!(!settings.gov_configured);
    assert_eq!(settings.gov.quorum, 0);
    assert_eq!(settings.gov.vote_window_ledgers, 0);
    assert_eq!(settings.fee_bps, 0);
    assert_eq!(settings.treasury, Some(treasury));
    assert_eq!(settings.tip_cooldown_window, TIP_COOLDOWN_LEDGERS);
    assert_eq!(settings.moderation_slash_bps, 0);
}

#[test]
fn test_gov_get_all_config_on_uninitialized_contract() {
    let env = Env::default();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    // Same fallbacks as the individual getters, no auth required.
    let settings = client.gov_get_all_config();

    assert!(!settings.gov_configured);
    assert_eq!(settings.fee_bps, client.get_fee_bps());
    assert_eq!(settings.treasury, None);
    assert_eq!(
        settings.tip_cooldown_window,
        client.get_tip_cooldown_window()
    );
    assert_eq!(settings.moderation_slash_bps, 0);
    assert!(env.auths().is_empty());
}

#[test]
fn test_gov_get_all_config_returns_gov_init_values() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    client.gov_init_config(&admin, &60, &100, &200, &50, &30);

    let settings = assert_matches_storage_and_getters(&env, &client);
    assert!(settings.gov_configured);
    let gov = settings.gov;

    assert_eq!(gov.quorum, 60);
    assert_eq!(gov.time_lock_ledgers, 100);
    assert_eq!(gov.vote_window_ledgers, 200);
    assert_eq!(gov.quorum_decay_rate_bps, 50);
    assert_eq!(gov.quorum_floor, 30);
    assert_eq!(gov.proposal_expiry_ledgers, 0);
}

#[test]
fn test_gov_get_all_config_matches_storage_after_governance_updates() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    client.gov_init_config(&admin, &60, &100, &200, &50, &30);
    let new_treasury = Address::generate(&env);

    // Change every `GovParameter` through the proposal flow.
    pass_proposal(&env, &client, GovParameter::FeeBps, 250, None);
    pass_proposal(
        &env,
        &client,
        GovParameter::Treasury,
        0,
        Some(new_treasury.clone()),
    );
    pass_proposal(&env, &client, GovParameter::TipCooldownWindow, 42, None);
    pass_proposal(&env, &client, GovParameter::ModerationSlashBps, 1_500, None);
    pass_proposal(&env, &client, GovParameter::GovTimeLock, 120, None);
    pass_proposal(&env, &client, GovParameter::GovVoteWindow, 300, None);
    // Last: 2 of 3 votes no longer meets a 70% quorum.
    pass_proposal(&env, &client, GovParameter::GovQuorum, 70, None);

    let settings = assert_matches_storage_and_getters(&env, &client);
    assert!(settings.gov_configured);
    let gov = settings.gov;

    assert_eq!(settings.fee_bps, 250);
    assert_eq!(settings.treasury, Some(new_treasury));
    assert_eq!(settings.tip_cooldown_window, 42);
    assert_eq!(settings.moderation_slash_bps, 1_500);
    assert_eq!(gov.quorum, 70);
    assert_eq!(gov.time_lock_ledgers, 120);
    assert_eq!(gov.vote_window_ledgers, 300);
    // Untouched fields keep their gov_init_config values.
    assert_eq!(gov.quorum_decay_rate_bps, 50);
    assert_eq!(gov.quorum_floor, 30);
}

#[test]
fn test_gov_get_all_config_matches_storage_after_admin_updates() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let new_treasury = Address::generate(&env);

    client.set_fee(&admin, &75);
    client.set_treasury(&admin, &new_treasury);
    client.set_tip_cooldown_window(&admin, &9);

    let settings = assert_matches_storage_and_getters(&env, &client);

    assert_eq!(settings.fee_bps, 75);
    assert_eq!(settings.treasury, Some(new_treasury));
    assert_eq!(settings.tip_cooldown_window, 9);
    assert!(!settings.gov_configured);
}
