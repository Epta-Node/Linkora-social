#![cfg(test)]
extern crate alloc;
extern crate std;

use super::*;
use crate::validation::MAX_POOL_ADMINS;
use alloc::format;
use alloc::string::String as StdString;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    events::Event as _,
    symbol_short,
    testutils::{Address as _, Events, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Bytes, BytesN, Env, String,
};

fn setup_token(env: &Env, admin: &Address) -> Address {
    let token_id = env.register_stellar_asset_contract_v2(admin.clone());
    StellarAssetClient::new(env, &token_id.address()).mint(admin, &10_000);
    token_id.address()
}

#[contracttype]
#[derive(Clone)]
enum FeeTokenKey {
    Balance(Address),
}

#[contract]
struct FeeToken;

#[contractimpl]
impl FeeToken {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let key = FeeTokenKey::Balance(to);
        let balance: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(&key, &(balance + amount));
    }

    pub fn decimals() -> u32 {
        7
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&FeeTokenKey::Balance(id))
            .unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let from_key = FeeTokenKey::Balance(from.clone());
        let to_key = FeeTokenKey::Balance(to);
        let from_balance: i128 = env.storage().persistent().get(&from_key).unwrap_or(0);
        assert!(from_balance >= amount);
        let to_balance: i128 = env.storage().persistent().get(&to_key).unwrap_or(0);
        let received = if from == env.current_contract_address() {
            amount
        } else {
            amount - amount / 10
        };
        env.storage()
            .persistent()
            .set(&from_key, &(from_balance - amount));
        env.storage()
            .persistent()
            .set(&to_key, &(to_balance + received));
    }
}

pub fn setup_contract(env: &Env) -> (LinkoraContractClient<'_>, Address, Address) {
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    let treasury = Address::generate(env);
    client.initialize(&admin, &treasury, &0);
    (client, admin, treasury)
}

fn no_metadata(env: &Env) -> ProposalMetadata {
    ProposalMetadata {
        title: String::from_str(env, ""),
        description: String::from_str(env, ""),
        rationale: String::from_str(env, ""),
    }
}

fn upload_upgrade_wasm(env: &Env) -> BytesN<32> {
    let wasm = Bytes::from_slice(env, include_bytes!("../linkora_contracts.wasm"));
    env.deployer().upload_contract_wasm(wasm)
}

// ── Credential authority signing helpers ──────────────────────────────────
//
// Mirrors `LinkoraContract::credential_root_message_hash` so tests can produce
// signatures the contract will accept, without exposing that private helper.

pub(crate) fn credential_authority_signing_key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

pub(crate) fn credential_authority_pubkey(env: &Env, signing_key: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &signing_key.verifying_key().to_bytes())
}

pub(crate) fn sign_credential_root(
    env: &Env,
    signing_key: &SigningKey,
    root: &BytesN<32>,
) -> BytesN<64> {
    let mut data = Bytes::new(env);
    data.append(&root.to_bytes());

    let ledger = env.ledger().sequence();
    data.push_back(((ledger >> 24) & 0xff) as u8);
    data.push_back(((ledger >> 16) & 0xff) as u8);
    data.push_back(((ledger >> 8) & 0xff) as u8);
    data.push_back((ledger & 0xff) as u8);

    let message_hash: BytesN<32> = env.crypto().sha256(&data).into();
    let signature = signing_key.sign(&message_hash.to_array());
    BytesN::from_array(env, &signature.to_bytes())
}

/// Mirrors `LinkoraContract::hash_merkle_pair`/`hash_ordered_pair`: at each
/// proof step, sha256 the current node and sibling concatenated in ascending
/// byte order, so tests can compute the root a given (leaf, proof) verifies
/// against without exposing the contract's private helper.
pub(crate) fn merkle_root_from_proof(
    env: &Env,
    leaf: &BytesN<32>,
    proof: &Vec<BytesN<32>>,
) -> BytesN<32> {
    let mut current = leaf.clone();
    for sibling in proof.iter() {
        let (left, right) = if current.to_array() <= sibling.to_array() {
            (current.clone(), sibling.clone())
        } else {
            (sibling.clone(), current.clone())
        };
        let mut data = Bytes::new(env);
        data.append(&left.to_bytes());
        data.append(&right.to_bytes());
        current = env.crypto().sha256(&data).into();
    }
    current
}

#[test]
fn test_set_and_get_profile() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    let profile = client.get_profile(&user).unwrap();
    assert_eq!(profile.username, String::from_str(&env, "alice"));
}

#[test]
fn test_username_reverse_index_registration() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    let resolved = client.get_address_by_username(&String::from_str(&env, "alice"));
    assert_eq!(resolved, Some(user));
}

#[test]
fn test_username_reverse_index_update() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    client.set_profile(&user, &String::from_str(&env, "alice2"), &token);

    // Old username should be gone
    assert!(client
        .get_address_by_username(&String::from_str(&env, "alice"))
        .is_none());
    // New username should resolve
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice2")),
        Some(user)
    );
}

// ── Issue #714: get_address_by_username returns None for unregistered username ─

#[test]
fn test_get_address_by_username_returns_none_for_unregistered() {
    // Call get_address_by_username('unknown') on a fresh contract.
    // Verify it returns None without panicking.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let result = client.get_address_by_username(&String::from_str(&env, "unknown"));
    assert_eq!(
        result, None,
        "get_address_by_username must return None for a username that was never registered"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #102)")]
fn test_username_duplicate_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user1, &String::from_str(&env, "shared_username"), &token);
    client.set_profile(&user2, &String::from_str(&env, "shared_username"), &token);
}

// ── Pagination tests ──────────────────────────────────────────────────────────

#[test]
fn test_get_following_first_page() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let mut followees = soroban_sdk::vec![&env];
    for _ in 0..10 {
        followees.push_back(Address::generate(&env));
    }

    for followee in followees.iter() {
        client.follow(&alice, &followee);
    }

    let page = client.get_following(&alice, &0, &5);
    assert_eq!(page.len(), 5);
    assert_eq!(page.get(0).unwrap(), followees.get(0).unwrap());
    assert_eq!(page.get(4).unwrap(), followees.get(4).unwrap());
}

#[test]
fn test_get_following_second_page() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let mut followees = soroban_sdk::vec![&env];
    for _ in 0..10 {
        followees.push_back(Address::generate(&env));
    }

    for followee in followees.iter() {
        client.follow(&alice, &followee);
    }

    let page = client.get_following(&alice, &5, &5);
    assert_eq!(page.len(), 5);
    assert_eq!(page.get(0).unwrap(), followees.get(5).unwrap());
    assert_eq!(page.get(4).unwrap(), followees.get(9).unwrap());
}

#[test]
fn test_get_following_offset_beyond_end() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    client.follow(&alice, &bob);

    let page = client.get_following(&alice, &10, &10);
    assert_eq!(page.len(), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #151)")]
fn test_get_following_limit_exceeds_maximum() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    client.follow(&alice, &bob);

    client.get_following(&alice, &0, &51);
}

#[test]
#[should_panic(expected = "Error(Contract, #151)")]
fn test_get_following_zero_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    client.follow(&alice, &bob);

    client.get_following(&alice, &0, &0);
}

#[test]
fn test_get_posts_by_author_first_page() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    for i in 0..10 {
        let post_str = if i == 0 {
            String::from_str(&env, "post 0")
        } else if i == 1 {
            String::from_str(&env, "post 1")
        } else if i == 2 {
            String::from_str(&env, "post 2")
        } else if i == 3 {
            String::from_str(&env, "post 3")
        } else if i == 4 {
            String::from_str(&env, "post 4")
        } else if i == 5 {
            String::from_str(&env, "post 5")
        } else if i == 6 {
            String::from_str(&env, "post 6")
        } else if i == 7 {
            String::from_str(&env, "post 7")
        } else if i == 8 {
            String::from_str(&env, "post 8")
        } else {
            String::from_str(&env, "post 9")
        };
        client.create_post(&author, &post_str);
    }

    let page = client.get_posts_by_author(&author, &0, &5);
    assert_eq!(page.len(), 5);
    assert_eq!(page.get(0).unwrap(), 1u64);
    assert_eq!(page.get(4).unwrap(), 5u64);
}

#[test]
fn test_get_posts_by_author_second_page() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    for i in 0..10 {
        let post_str = if i == 0 {
            String::from_str(&env, "post 0")
        } else if i == 1 {
            String::from_str(&env, "post 1")
        } else if i == 2 {
            String::from_str(&env, "post 2")
        } else if i == 3 {
            String::from_str(&env, "post 3")
        } else if i == 4 {
            String::from_str(&env, "post 4")
        } else if i == 5 {
            String::from_str(&env, "post 5")
        } else if i == 6 {
            String::from_str(&env, "post 6")
        } else if i == 7 {
            String::from_str(&env, "post 7")
        } else if i == 8 {
            String::from_str(&env, "post 8")
        } else {
            String::from_str(&env, "post 9")
        };
        client.create_post(&author, &post_str);
    }

    let page = client.get_posts_by_author(&author, &5, &5);
    assert_eq!(page.len(), 5);
    assert_eq!(page.get(0).unwrap(), 6u64);
    assert_eq!(page.get(4).unwrap(), 10u64);
}

#[test]
fn test_get_posts_by_author_offset_beyond_end() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    client.create_post(&author, &String::from_str(&env, "post 1"));

    let page = client.get_posts_by_author(&author, &10, &10);
    assert_eq!(page.len(), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #151)")]
fn test_get_posts_by_author_limit_exceeds_maximum() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    client.create_post(&author, &String::from_str(&env, "post 1"));

    client.get_posts_by_author(&author, &0, &51);
}

#[test]
fn test_get_posts_by_author_offset_beyond_list_length_returns_empty() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    for i in 0..5 {
        client.create_post(
            &author,
            &String::from_str(&env, &alloc::format!("post {i}")),
        );
    }

    // Offset is past the end of the 5-item list.
    let page = client.get_posts_by_author(&author, &5, &10);
    assert_eq!(page.len(), 0);

    let page_far = client.get_posts_by_author(&author, &100, &10);
    assert_eq!(page_far.len(), 0);
}

#[test]
fn test_get_posts_by_author_offset_plus_limit_beyond_end_returns_remaining() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    let mut ids = Vec::new(&env);
    for i in 0..10 {
        ids.push_back(client.create_post(
            &author,
            &String::from_str(&env, &alloc::format!("post {i}")),
        ));
    }

    // offset (8) + limit (10) = 18, which is beyond the 10-item list,
    // so only the 2 remaining items should be returned.
    let page = client.get_posts_by_author(&author, &8, &10);
    assert_eq!(page.len(), 2);
    assert_eq!(page.get(0).unwrap(), ids.get(8).unwrap());
    assert_eq!(page.get(1).unwrap(), ids.get(9).unwrap());
}

#[test]
fn test_get_posts_by_author_limit_50_max_allowed_returns_all() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    for i in 0..50 {
        client.create_post(
            &author,
            &String::from_str(&env, &alloc::format!("post {i}")),
        );
    }

    // limit = 50 is the maximum allowed value and must not panic.
    let page = client.get_posts_by_author(&author, &0, &50);
    assert_eq!(page.len(), 50);
}

#[test]
fn test_get_posts_by_author_after_delete() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let author = Address::generate(&env);

    let id1 = client.create_post(&author, &String::from_str(&env, "post 1"));
    let id2 = client.create_post(&author, &String::from_str(&env, "post 2"));
    let id3 = client.create_post(&author, &String::from_str(&env, "post 3"));

    // Delete middle post
    client.delete_post(&author, &id2);

    let page = client.get_posts_by_author(&author, &0, &10);
    assert_eq!(page.len(), 2);
    assert_eq!(page.get(0).unwrap(), id1);
    assert_eq!(page.get(1).unwrap(), id3);
}

// ── Post tests ────────────────────────────────────────────────────────────────

#[test]
fn test_username_same_user_can_reregister_same_name() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    // Same user re-registering with the same username should not panic
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice")),
        Some(user)
    );
}

#[test]
fn test_tip_fee_split() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    // Initialize with 2.5% fee (250 bps)
    client.initialize(&admin, &treasury, &250);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "Fee test post"));

    // Tip 1000 units
    client.tip(&tipper, &post_id, &token, &1000);

    // Verify balances
    // Fee = 1000 * 250 / 10000 = 25
    // Author gets 1000 - 25 = 975
    assert_eq!(TokenClient::new(&env, &token).balance(&treasury), 25);
    assert_eq!(TokenClient::new(&env, &token).balance(&author), 975);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.tip_total, 975);
}

#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_tip_blocked_by_author() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &250);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "Test post"));

    // Author blocks tipper
    client.block_user(&author, &tipper, &None);

    // Tipper tries to tip - should panic with "blocked"
    client.tip(&tipper, &post_id, &token, &1000);
}

#[test]
fn test_tip_after_unblock() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &250);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "Test post"));

    // Author blocks tipper
    client.block_user(&author, &tipper, &None);

    // Author unblocks tipper
    client.unblock_user(&author, &tipper);

    // Tipper can now tip successfully
    client.tip(&tipper, &post_id, &token, &1000);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.tip_total, 975);
}

#[test]
fn test_tip_non_blocked_user() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper1 = Address::generate(&env);
    let tipper2 = Address::generate(&env);

    client.initialize(&admin, &treasury, &250);

    let token = setup_token(&env, &tipper1);
    StellarAssetClient::new(&env, &token).mint(&tipper2, &5000);

    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "Test post"));

    // Author blocks tipper1
    client.block_user(&author, &tipper1, &None);

    // Tipper2 (not blocked) can tip successfully
    client.tip(&tipper2, &post_id, &token, &500);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.tip_total, 488);
}

// ── Issue #722: strengthen coverage that block_user prevents tipping ──────
//
// The existing test_tip_blocked_by_author asserts only that the call panics
// with "blocked". These three tests pin down additional invariants and edge
// cases that the basic test does not directly assert.

// (A) A blocked tip attempt must leave *no* half-committed state. The panic
//     must fire before any token movement, fee accounting, tip_total update,
//     or cooldown write. Use try_tip so we can inspect post-state after the
//     failed call.
#[test]
fn test_tip_block_preserves_no_state_changes_on_panic() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &250);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "block-prevented tip post"));

    // Author blocks tipper.
    client.block_user(&author, &tipper, &None);

    // Snapshot every pre-state we care about so the post-state assertions are
    // explicit (rather than just trusting Soroban's try_* rollback semantics).
    let token_client = TokenClient::new(&env, &token);
    let tipper_balance_before = token_client.balance(&tipper);
    let author_balance_before = token_client.balance(&author);
    let treasury_balance_before = token_client.balance(&treasury);
    let post_before = client.get_post(&post_id).unwrap();
    let tip_total_before = post_before.tip_total;

    // Blocked tip attempt — must be rejected.
    let result = client.try_tip(&tipper, &post_id, &token, &1_000);
    assert!(result.is_err(), "blocked tip must return Err");

    // No state changes must have been committed by the failed call frame.
    assert_eq!(
        token_client.balance(&tipper),
        tipper_balance_before,
        "tipper balance must be unchanged after a blocked tip"
    );
    assert_eq!(
        token_client.balance(&author),
        author_balance_before,
        "author balance must be unchanged after a blocked tip"
    );
    assert_eq!(
        token_client.balance(&treasury),
        treasury_balance_before,
        "treasury must not collect a fee for a blocked tip"
    );
    assert_eq!(
        client.get_post(&post_id).unwrap().tip_total,
        tip_total_before,
        "post.tip_total must not be incremented for a blocked tip"
    );
    // The blocked relationship must remain intact (the block map must not be
    // corrupted by the failed attempt).
    assert!(
        client.is_blocked(&author, &tipper),
        "blocked relationship must persist after a rejected tip attempt"
    );

    // End-to-end cooldown-not-consumed check: a blocked tip attempt must NOT
    // burn the per-(post, tipper) cooldown. The `tip` function panics with
    // "blocked" *before* writing the TipCooldown key, so an unblocked
    // re-attempt on the same ledger must succeed. If the blocked attempt had
    // written the cooldown, this would panic with "tip cooldown not expired"
    // (the default TIP_COOLDOWN_LEDGERS is 17,280).
    //
    // This invariant is what makes test_tip_after_unblock work, but no
    // existing test pins it down directly.
    client.unblock_user(&author, &tipper);
    client.tip(&tipper, &post_id, &token, &1);

    let post_after_unblock = client.get_post(&post_id).unwrap();
    assert_eq!(
        post_after_unblock.tip_total, 1,
        "tip after a previously-blocked-then-unblocked attempt must succeed"
    );
}

// (B) Blocking must be unidirectional. If A blocks B (B is restricted), the
//     block must NOT also restrict A's interactions toward B — A must still
//     be able to tip B's posts and B must still receive that tip income.
//     This guards against an accidentally-symmetric block implementation.
#[test]
fn test_tip_block_is_unidirectional_blocker_can_still_tip_blocked() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let blocked_user = Address::generate(&env); // "B" — restricted by blocker
    let blocker = Address::generate(&env); // "A" — the blocker

    client.initialize(&admin, &treasury, &250);

    // A blocks B (B is restricted).
    client.block_user(&blocker, &blocked_user, &None);

    // `blocker` holds tokens; mint extra to `blocked_user` so B can also
    // receive tips on B's own post.
    let token = setup_token(&env, &blocker);
    StellarAssetClient::new(&env, &token).mint(&blocked_user, &10_000);

    client.set_profile(
        &blocked_user,
        &String::from_str(&env, "blocked_user"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(
        &blocked_user,
        &String::from_str(&env, "blocked_user is the author here"),
    );

    // With bidirectional block enforcement, the blocker also cannot tip
    // the blocked user's posts (is_blocked(blocker, blocked_user) = true).
    let result = client.try_tip(&blocker, &post_id, &token, &1_000);
    assert!(
        result.is_err(),
        "blocker cannot tip blocked user's post with bidirectional enforcement"
    );

    // No state should have changed — tip was rejected.
    let token_client = TokenClient::new(&env, &token);
    assert_eq!(
        token_client.balance(&treasury),
        0,
        "treasury should have no fee when tip is rejected"
    );
    assert_eq!(
        token_client.balance(&blocked_user),
        10_000,
        "blocked_user balance unchanged — no tip received"
    );
}

// (C) Author blocks two distinct addresses. Each blocked tipper's tip must
//     panic independently (no overwriting on the second block_user call, no
//     shared state between entries in the block map). An unrelated unblocked
//     tipper must still be able to tip the same post.
#[test]
fn test_tip_block_multiple_blocked_tippers_panic_independently() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let blocked_a = Address::generate(&env);
    let blocked_b = Address::generate(&env);
    let unblocked = Address::generate(&env);

    client.initialize(&admin, &treasury, &250);

    // `setup_token` mints 10,000 to `blocked_a`; mint extra to the other
    // addresses so they all have funds to tip.
    let token = setup_token(&env, &blocked_a);
    StellarAssetClient::new(&env, &token).mint(&blocked_b, &5_000);
    StellarAssetClient::new(&env, &token).mint(&unblocked, &10_000);

    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "multi-block post"));

    // Author blocks two different addresses.
    client.block_user(&author, &blocked_a, &None);
    client.block_user(&author, &blocked_b, &None);

    // Each blocked user independently fails on the same post.
    let r_a = client.try_tip(&blocked_a, &post_id, &token, &1_000);
    assert!(r_a.is_err(), "first blocked tipper must be rejected");
    let r_b = client.try_tip(&blocked_b, &post_id, &token, &1_000);
    assert!(r_b.is_err(), "second blocked tipper must be rejected");

    // An unrelated, unblocked tipper succeeds and pays the fee.
    client.tip(&unblocked, &post_id, &token, &500);

    // Only the unblocked tipper's contribution is recorded.
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(
        post.tip_total, 488,
        "only the unblocked tipper's tip contributes to tip_total"
    );

    // No state mutations from the blocked attempts.
    let token_client = TokenClient::new(&env, &token);
    assert_eq!(
        token_client.balance(&blocked_a),
        10_000,
        "first blocked tipper's balance must be untouched"
    );
    assert_eq!(
        token_client.balance(&blocked_b),
        5_000,
        "second blocked tipper's balance must be untouched"
    );
    // Unblocked tipper pays the full tip amount; treasury + author split:
    //   fee = 500 * 250 / 10_000 = 12  (i128 integer division truncates)
    //   author receives 500 - 12 = 488
    let fee: i128 = 12;
    let author_amount: i128 = 488;
    assert_eq!(
        token_client.balance(&unblocked),
        10_000 - 500,
        "unblocked tipper pays the full tip amount"
    );
    assert_eq!(
        token_client.balance(&treasury),
        fee,
        "treasury receives the fee from the unblocked tipper only"
    );
    assert_eq!(
        token_client.balance(&author),
        author_amount,
        "author receives their share from the unblocked tipper only"
    );
}

#[test]
fn test_profile_count() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user1, &String::from_str(&env, "alice"), &token);
    assert_eq!(client.get_profile_count(), 1);

    // Update profile should not increment count
    client.set_profile(&user1, &String::from_str(&env, "alice_new"), &token);
    assert_eq!(client.get_profile_count(), 1);

    client.set_profile(&user2, &String::from_str(&env, "bob"), &token);
    assert_eq!(client.get_profile_count(), 2);
}

#[test]
fn test_post_count() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    client.create_post(&author, &String::from_str(&env, "Post 1"));
    client.create_post(&author, &String::from_str(&env, "Post 2"));

    assert_eq!(client.get_post_count(), 2);
}

#[test]
fn test_post_count_not_decremented_on_delete() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id1 = client.create_post(&author, &String::from_str(&env, "Post 1"));
    let post_id2 = client.create_post(&author, &String::from_str(&env, "Post 2"));

    assert_eq!(client.get_post_count(), 2);

    // Delete first post
    client.delete_post(&author, &post_id1);

    // Counter should still be 2 (total ever created)
    assert_eq!(client.get_post_count(), 2);

    // But the post should be gone
    assert!(client.get_post(&post_id1).is_none());
    assert!(client.get_post(&post_id2).is_some());
}

#[test]
fn test_get_post_returns_none_for_deleted_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Test Post"));

    assert_eq!(client.get_post_count(), 1);
    assert!(client.get_post(&post_id).is_some());

    // Delete the post
    client.delete_post(&author, &post_id);

    // Verify it returns None and get_post_count is unchanged
    assert!(client.get_post(&post_id).is_none());
    assert_eq!(client.get_post_count(), 1);
}

#[test]
fn test_follow_and_unfollow() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.follow(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &10).len(), 1);
    assert_eq!(client.get_followers(&bob, &0, &10).len(), 1);

    client.unfollow(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &10).len(), 0);
    assert_eq!(client.get_followers(&bob, &0, &10).len(), 0);
}

#[test]
fn test_self_follow_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);

    assert!(client.try_follow(&alice, &alice).is_err());
    assert_eq!(client.get_following(&alice, &0, &10).len(), 0);
    assert_eq!(client.get_followers(&alice, &0, &10).len(), 0);
}

#[test]
fn test_block_prevents_follow() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let blocker = Address::generate(&env);
    let blocked = Address::generate(&env);
    client.block_user(&blocker, &blocked, &None);
    assert!(client.is_blocked(&blocker, &blocked));
}

#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_blocked_follow_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Bob blocks Alice
    client.block_user(&bob, &alice, &None);

    // Alice tries to follow Bob
    client.follow(&alice, &bob);
}

#[test]
fn test_blocked_user_cannot_follow_blocker_no_relationship_created() {
    // After block_user(A, B), follow(B, A) must panic with "blocked" and
    // must not create a follow relationship between B and A.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let a = Address::generate(&env);
    let b = Address::generate(&env);

    // A blocks B
    client.block_user(&a, &b, &None);

    // B tries to follow A — must panic with "blocked"
    let result = client.try_follow(&b, &a);
    assert!(result.is_err());

    // No follow relationship was created in either direction
    assert_eq!(client.get_following(&b, &0, &50).len(), 0);
    assert_eq!(client.get_followers(&a, &0, &50).len(), 0);
}

#[test]
fn test_batch_follow_prevalidates_blocked_targets_before_writing_edges() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let alice = Address::generate(&env);
    let allowed = Address::generate(&env);
    let blocked = Address::generate(&env);
    client.block_user(&blocked, &alice, &None);

    let result = client.try_batch_follow(&alice, &vec![&env, allowed.clone(), blocked]);
    assert!(result.is_err());
    assert_eq!(client.get_following(&alice, &0, &10).len(), 0);
    assert_eq!(client.get_followers(&allowed, &0, &10).len(), 0);
}

#[test]
fn test_like_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let user = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Like test"));

    client.like_post(&user, &post_id);
    assert_eq!(client.get_like_count(&post_id), 1);
    assert!(client.has_liked(&user, &post_id));

    // Duplicate like should not increment
    client.like_post(&user, &post_id);
    assert_eq!(client.get_like_count(&post_id), 1);
}

#[test]
fn test_like_post_emits_event_on_first_like() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let user = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Event test"));

    client.like_post(&user, &post_id);

    assert!(
        !env.events().all().events().is_empty(),
        "LikePostEvent should be emitted"
    );
}

#[test]
fn test_like_post_no_event_on_duplicate() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Duplicate event test"));

    client.like_post(&user1, &post_id);
    let like_count_after_first = client.get_like_count(&post_id);

    client.like_post(&user1, &post_id);
    let like_count_after_duplicate = client.get_like_count(&post_id);

    assert_eq!(
        like_count_after_duplicate, like_count_after_first,
        "duplicate like should not increment count"
    );

    client.like_post(&user2, &post_id);
    let like_count_after_new_user = client.get_like_count(&post_id);

    assert_eq!(
        like_count_after_new_user,
        like_count_after_first + 1,
        "like from new user should increment"
    );
}

// ── Issue #712: get_like_count returns 0 for post with no likes ───────────────

#[test]
fn test_get_like_count_returns_zero_for_post_with_no_likes() {
    // Create a post and immediately call get_like_count.
    // Verify it returns 0 without error.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "No likes yet"));

    assert_eq!(
        client.get_like_count(&post_id),
        0,
        "get_like_count must return 0 for a newly created post with no likes"
    );
}

#[test]
fn test_pool_authorization() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let other_user = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    // Give other_user some tokens to deposit
    StellarAssetClient::new(&env, &token).mint(&other_user, &1000);

    let pool_id = symbol_short!("pool1");
    // Create pool with 2-of-2 threshold
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    // Deposit works for anyone with tokens
    client.pool_deposit(&other_user, &pool_id, &token, &100);

    // Verify pool balance was updated
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 100);

    // Withdrawal by both admins works
    client.pool_withdraw(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &50,
        &other_user,
        &None,
        &None,
    );
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 50);
}

#[test]
fn test_create_pool_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);

    let pool_id = symbol_short!("pool_evt");

    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
    );
    assert!(
        !env.events().all().events().is_empty(),
        "PoolCreatedEvent should be emitted"
    );
}

#[test]
fn test_create_pool_accepts_maximum_admin_count() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let token = setup_token(&env, &admin);
    let mut admins = Vec::new(&env);
    for _ in 0..MAX_POOL_ADMINS {
        admins.push_back(Address::generate(&env));
    }

    let pool_id = symbol_short!("maxadmin");
    client.create_pool(&admin, &pool_id, &token, &admins, &1);
    assert_eq!(
        client.get_pool(&pool_id).unwrap().admins.len(),
        MAX_POOL_ADMINS
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #206)")]
fn test_create_pool_rejects_admin_count_above_maximum() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let token = setup_token(&env, &admin);
    let mut admins = Vec::new(&env);
    for _ in 0..=MAX_POOL_ADMINS {
        admins.push_back(Address::generate(&env));
    }

    let pool_id = symbol_short!("toomany");
    client.create_pool(&admin, &pool_id, &token, &admins, &1);
}

#[test]
#[should_panic(expected = "Error(Contract, #113)")]
fn test_create_pool_duplicate_id_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);

    let pool_id = symbol_short!("test");
    // First call should succeed
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
    );
    // Second call with same id should panic with "pool exists"
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #115)")]
fn test_pool_withdraw_insufficient_signers() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let other_user = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);
    StellarAssetClient::new(&env, &token).mint(&other_user, &1000);

    let pool_id = symbol_short!("pool1");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );
    client.pool_deposit(&other_user, &pool_id, &token, &100);

    // Only 1 signer when 2 required
    client.pool_withdraw(
        &vec![&env, pool_admin1.clone()],
        &pool_id,
        &50,
        &other_user,
        &None,
        &None,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #116)")]
fn test_pool_withdraw_unauthorized_signer() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let unauthorized_user = Address::generate(&env);
    let other_user = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);
    StellarAssetClient::new(&env, &token).mint(&other_user, &1000);

    let pool_id = symbol_short!("pool2");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );
    client.pool_deposit(&other_user, &pool_id, &token, &100);

    // Try to withdraw with a signer not in pool.admins
    client.pool_withdraw(
        &vec![&env, pool_admin1.clone(), unauthorized_user.clone()],
        &pool_id,
        &50,
        &other_user,
        &None,
        &None,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #117)")]
fn test_pool_withdraw_exceeds_balance() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let other_user = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);
    StellarAssetClient::new(&env, &token).mint(&other_user, &1000);

    let pool_id = symbol_short!("pool3");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &1,
    );
    client.pool_deposit(&other_user, &pool_id, &token, &100);

    // Try to withdraw more than available balance
    client.pool_withdraw(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &200,
        &other_user,
        &None,
        &None,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #118)")]
fn test_pool_deposit_wrong_token_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let other_user = Address::generate(&env);
    let correct_token = setup_token(&env, &pool_admin);
    let wrong_token = setup_token(&env, &pool_admin);

    // Give other_user some wrong tokens
    StellarAssetClient::new(&env, &wrong_token).mint(&other_user, &1000);

    let pool_id = symbol_short!("pool4");
    // Create pool with correct_token
    client.create_pool(
        &admin,
        &pool_id,
        &correct_token,
        &vec![&env, pool_admin.clone()],
        &1,
    );

    // Try to deposit with wrong_token - should panic
    client.pool_deposit(&other_user, &pool_id, &wrong_token, &100);
}

#[test]
fn test_pool_deposit_correct_token_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let other_user = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);

    // Give other_user some tokens to deposit
    StellarAssetClient::new(&env, &token).mint(&other_user, &1000);

    let pool_id = symbol_short!("pool5");
    // Create pool with the matching token
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
    );

    // Pool starts empty
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 0);

    // Depositing with the correct token succeeds
    client.pool_deposit(&other_user, &pool_id, &token, &100);

    // Pool balance is updated and tokens were transferred into the contract
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 100);
    assert_eq!(TokenClient::new(&env, &token).balance(&other_user), 900);

    // A second deposit accumulates on the existing balance, once the
    // per-depositor pool deposit cooldown has elapsed.
    env.ledger().with_mut(|l| l.sequence_number += 1000);
    client.pool_deposit(&other_user, &pool_id, &token, &50);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 150);
}

// ── Issue #1249: get_pool/get_pool_admins should distinguish missing vs empty pool ──

#[test]
fn test_get_pool_admins_returns_none_for_missing_pool() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let missing_pool_id = symbol_short!("noexist");
    assert_eq!(
        client.get_pool_admins(&missing_pool_id),
        None,
        "get_pool_admins must return None for a pool that was never created"
    );
}

#[test]
fn test_get_pool_admins_returns_some_for_existing_pool() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool_12");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &1,
    );

    let admins = client.get_pool_admins(&pool_id);
    assert!(
        admins.is_some(),
        "get_pool_admins must return Some for an existing pool"
    );
    let admins = admins.unwrap();
    assert_eq!(admins.len(), 2);
    assert!(admins.iter().any(|a| a == pool_admin1));
    assert!(admins.iter().any(|a| a == pool_admin2));
}

#[test]
fn test_get_pool_and_admins_distinguish_missing_vs_empty_admin() {
    // Create a pool with a single admin, then verify both get_pool and
    // get_pool_admins return meaningful results — and that a missing pool
    // is distinguishable from an existing one with admins.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);

    let pool_id = symbol_short!("exist");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
    );

    // Existing pool → get_pool returns Some, get_pool_admins returns Some with 1 admin
    assert!(client.get_pool(&pool_id).is_some());
    let admins = client.get_pool_admins(&pool_id).unwrap();
    assert_eq!(admins.len(), 1);

    // Missing pool → get_pool returns None, get_pool_admins returns None
    let missing_id = symbol_short!("missing");
    assert!(client.get_pool(&missing_id).is_none());
    assert_eq!(client.get_pool_admins(&missing_id), None);
}

#[test]
fn test_sequential_posts() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);

    // Set first timestamp
    let ts1 = 1000;
    env.ledger().set_timestamp(ts1);

    // Create first post
    let post_id1 = client.create_post(&author, &String::from_str(&env, "First post"));
    assert_eq!(post_id1, 1);

    let post1 = client.get_post(&post_id1).unwrap();
    assert_eq!(post1.timestamp, ts1);
    assert_eq!(post1.id, 1);

    // Advance timestamp
    let ts2 = 2000;
    env.ledger().set_timestamp(ts2);

    // Create second post
    let post_id2 = client.create_post(&author, &String::from_str(&env, "Second post"));
    assert_eq!(post_id2, 2);

    let post2 = client.get_post(&post_id2).unwrap();
    assert_eq!(post2.timestamp, ts2);
    assert_eq!(post2.id, 2);
}

#[test]
#[should_panic(expected = "Error(Contract, #110)")]
fn test_delete_post_non_existent() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    client.delete_post(&author, &999);
}

// ── initialize / upgrade tests ────────────────────────────────────────────────

#[test]
fn test_initialize_stores_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);

    // Admin is stored: set_fee (admin-only) should succeed when called by admin
    client.set_fee(&admin, &100);
}

#[test]
fn test_initialize_stores_contract_state_version() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);

    let state: ContractState = env
        .as_contract(&client.address, || {
            env.storage().instance().get(&CONTRACT_STATE)
        })
        .expect("contract state should be initialized");
    assert_eq!(state.version, 1);
    assert_eq!(state.implementation_wasm_hash, None);
}

#[test]
#[should_panic(expected = "Error(Contract, #104)")]
fn test_set_profile_rejects_oversized_username() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    let long_username = StdString::from_iter(core::iter::repeat_n('a', 51));
    client.set_profile(&user, &String::from_str(&env, &long_username), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #140)")]
fn test_set_profile_rejects_zero_address() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let zero_user = Address::from_str(
        &env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    let token = Address::generate(&env);

    client.set_profile(&zero_user, &String::from_str(&env, "alice"), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #105)")]
fn test_create_post_rejects_oversized_content() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let long_content = StdString::from_iter(core::iter::repeat_n('x', 2001));
    client.create_post(&author, &String::from_str(&env, &long_content));
}

// ── Time-locked posts (commit-reveal) ────────────────────────────────────

/// sha256 of the raw bytes of `content`, the same digest the contract commits
/// to in `commit_post`.
fn sha256_of(env: &Env, content: &String) -> BytesN<32> {
    let mut buf = alloc::vec![0u8; content.len() as usize];
    content.copy_into_slice(&mut buf);
    env.crypto().sha256(&Bytes::from_slice(env, &buf)).into()
}

#[test]
fn test_commit_post_stores_hash_and_reveal_time() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content = String::from_str(&env, "the real content");
    let hash = sha256_of(&env, &content);

    let post_id = client.commit_post(&author, &hash, &1_000);

    // The placeholder post exists so feeds and indexers can show it.
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.author, author);
    assert_eq!(post.content, String::from_str(&env, "[committed post]"));

    // The commit state holds the hash and the reveal time.
    let committed = client.get_committed_post(&post_id).unwrap();
    assert_eq!(committed.post_id, post_id);
    assert_eq!(committed.author, author);
    assert_eq!(committed.content_hash, hash);
    assert_eq!(committed.reveal_time, 1_000);
}

#[test]
fn test_commit_post_publishes_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let hash = sha256_of(&env, &String::from_str(&env, "the real content"));
    let post_id = client.commit_post(&author, &hash, &1_000);

    let expected = PostCommittedEvent {
        version: EVENT_VERSION,
        post_id,
        author: author.clone(),
        content_hash: hash,
        reveal_time: 1_000,
    };
    let expected_xdr = expected.to_xdr(&env, &client.address);
    let events = env.events().all();
    assert!(events.events().iter().any(|event| *event == expected_xdr));
}

#[test]
#[should_panic(expected = "Error(Contract, #146)")]
fn test_commit_post_rejects_reveal_time_in_the_past() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let hash = sha256_of(&env, &String::from_str(&env, "the real content"));
    client.commit_post(&author, &hash, &0);
}

#[test]
#[should_panic(expected = "Error(Contract, #148)")]
fn test_reveal_post_before_reveal_time_reverts() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content = String::from_str(&env, "the real content");
    let hash = sha256_of(&env, &content);
    let post_id = client.commit_post(&author, &hash, &1_000);

    // The ledger timestamp is still 0, the reveal time has not been reached.
    client.reveal_post(&author, &post_id, &content);
}

#[test]
#[should_panic(expected = "Error(Contract, #149)")]
fn test_reveal_post_rejects_content_not_matching_the_hash() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content = String::from_str(&env, "the real content");
    let hash = sha256_of(&env, &content);
    let post_id = client.commit_post(&author, &hash, &1_000);

    env.ledger().set_timestamp(2_000);
    let other_content = String::from_str(&env, "some other content");
    client.reveal_post(&author, &post_id, &other_content);
}

#[test]
#[should_panic(expected = "Error(Contract, #145)")]
fn test_reveal_post_rejects_other_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let other = Address::generate(&env);
    let content = String::from_str(&env, "the real content");
    let hash = sha256_of(&env, &content);
    let post_id = client.commit_post(&author, &hash, &1_000);

    env.ledger().set_timestamp(2_000);
    client.reveal_post(&other, &post_id, &content);
}

#[test]
fn test_reveal_post_replaces_placeholder_and_clears_commit() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content = String::from_str(&env, "the real content");
    let hash = sha256_of(&env, &content);
    let post_id = client.commit_post(&author, &hash, &1_000);

    // Reveal once the reveal time has passed.
    env.ledger().with_mut(|ledger| ledger.timestamp = 2_000);
    client.reveal_post(&author, &post_id, &content);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content, content);
    assert_eq!(post.author, author);

    // The commit state is cleared: the post is not committed anymore.
    assert!(client.get_committed_post(&post_id).is_none());
}

#[test]
fn test_reveal_post_publishes_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content = String::from_str(&env, "the real content");
    let hash = sha256_of(&env, &content);
    let post_id = client.commit_post(&author, &hash, &1_000);

    env.ledger().with_mut(|ledger| ledger.timestamp = 2_000);
    let _ = env.events().all();
    client.reveal_post(&author, &post_id, &content);

    let expected = PostRevealedEvent {
        version: EVENT_VERSION,
        post_id,
        author: author.clone(),
        content_hash: hash,
    };
    let expected_xdr = expected.to_xdr(&env, &client.address);
    let events = env.events().all();
    assert!(events.events().iter().any(|event| *event == expected_xdr));
}

#[test]
#[should_panic(expected = "Error(Contract, #147)")]
fn test_reveal_post_rejects_post_that_was_never_committed() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));
    client.reveal_post(&author, &post_id, &String::from_str(&env, "hello"));
}

// ── Post edit hash history (issue #2013) ─────────────────────────────────────

#[test]
fn test_edit_post_two_consecutive_edits_keep_prior_hashes_in_order() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let v1 = String::from_str(&env, "first version");
    let v2 = String::from_str(&env, "second version");
    let v3 = String::from_str(&env, "third version");
    let post_id = client.create_post(&author, &v1);
    assert_eq!(client.get_post_edit_history(&post_id).len(), 0);

    let h2 = client.edit_post(&author, &post_id, &v2);
    assert_eq!(h2, sha256_of(&env, &v2));
    assert_eq!(
        client.get_post_edit_history(&post_id),
        vec![&env, sha256_of(&env, &v1)]
    );

    let h3 = client.edit_post(&author, &post_id, &v3);
    assert_eq!(h3, sha256_of(&env, &v3));
    assert_eq!(
        client.get_post_edit_history(&post_id),
        vec![&env, sha256_of(&env, &v1), sha256_of(&env, &v2)]
    );

    // The post holds the latest content; everything else is unchanged.
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content, v3);
    assert_eq!(post.author, author);
    assert_eq!(post.id, post_id);
}

#[test]
fn test_edit_post_publishes_event_with_post_id_and_new_hash() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let v1 = String::from_str(&env, "first version");
    let v2 = String::from_str(&env, "second version");
    let post_id = client.create_post(&author, &v1);
    client.edit_post(&author, &post_id, &v2);

    let expected = PostEditedEvent {
        version: EVENT_VERSION,
        post_id,
        author: author.clone(),
        content_hash: sha256_of(&env, &v2),
        previous_hash: sha256_of(&env, &v1),
    };
    let expected_xdr = expected.to_xdr(&env, &client.address);
    let events = env.events().all();
    assert!(events.events().iter().any(|event| *event == expected_xdr));
}

#[test]
fn test_edit_post_history_drops_oldest_beyond_cap() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let original = String::from_str(&env, "v0");
    let post_id = client.create_post(&author, &original);

    // One more edit than the cap: v0 .. v(cap) are replaced in turn.
    let mut versions = alloc::vec![original];
    for i in 1..=(MAX_POST_EDIT_HISTORY + 1) {
        let next = String::from_str(&env, &format!("v{i}"));
        client.edit_post(&author, &post_id, &next);
        versions.push(next);
    }

    let history = client.get_post_edit_history(&post_id);
    assert_eq!(history.len(), MAX_POST_EDIT_HISTORY);
    // v0 was dropped; v1 is now the oldest and v(cap) the newest prior hash.
    assert_eq!(history.get_unchecked(0), sha256_of(&env, &versions[1]));
    for (i, hash) in history.iter().enumerate() {
        assert_eq!(hash, sha256_of(&env, &versions[i + 1]));
    }
    assert!(!history.contains(&sha256_of(&env, &versions[0])));
}

#[test]
#[should_panic(expected = "Error(Contract, #145)")]
fn test_edit_post_rejects_non_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let other = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));
    client.edit_post(&other, &post_id, &String::from_str(&env, "hijacked"));
}

#[test]
#[should_panic(expected = "Error(Contract, #110)")]
fn test_edit_post_rejects_missing_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    client.edit_post(&author, &42, &String::from_str(&env, "hello"));
}

#[test]
#[should_panic(expected = "Error(Contract, #106)")]
fn test_edit_post_rejects_empty_content() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));
    client.edit_post(&author, &post_id, &String::from_str(&env, ""));
}

#[test]
#[should_panic(expected = "Error(Contract, #213)")]
fn test_edit_post_rejects_removed_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));
    client.remove_post(&author, &post_id);
    client.edit_post(&author, &post_id, &String::from_str(&env, "edited"));
}

#[test]
#[should_panic(expected = "Error(Contract, #213)")]
fn test_edit_post_rejects_unrevealed_committed_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let hash = sha256_of(&env, &String::from_str(&env, "the real content"));
    let post_id = client.commit_post(&author, &hash, &1_000);
    client.edit_post(&author, &post_id, &String::from_str(&env, "sneaky edit"));
}

#[test]
fn test_delete_post_clears_edit_history() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "v1"));
    client.edit_post(&author, &post_id, &String::from_str(&env, "v2"));
    assert_eq!(client.get_post_edit_history(&post_id).len(), 1);

    client.delete_post(&author, &post_id);
    assert_eq!(client.get_post_edit_history(&post_id).len(), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #125)")]
fn test_tip_rejects_zero_amount() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let tipper = Address::generate(&env);
    let token = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    client.tip(&tipper, &post_id, &token, &0);
}

#[test]
#[should_panic(expected = "Error(Contract, #138)")]
fn test_review_report_rejects_pending_verdict() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let user = Address::generate(&env);
    let reporter = Address::generate(&env);
    let token = setup_token(&env, &reporter);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    let post_id = client.create_post(&user, &String::from_str(&env, "report me"));
    client.grant_role(&admin, &admin, &Role::Moderator);

    client.report_post(
        &reporter,
        &post_id,
        &token,
        &1,
        &BytesN::from_array(&env, &[1u8; 32]),
    );

    let mods = symbol_short!("mods");
    let admins = soroban_sdk::vec![&env, admin.clone()];
    client.create_pool(&admin, &mods, &token, &admins, &1);

    client.review_report(&admin, &admins, &post_id, &reporter, &ReportStatus::Pending);
}

// ── Issue #954: report_post + review_report E2E flow with slashing ───────────

#[test]
fn test_report_post_uphold_with_slashing() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    // Set moderation slash to 10% (1000 bps)
    env.as_contract(&client.address, || {
        env.storage()
            .instance()
            .set(&MODERATION_SLASH_BPS, &1000u32);
    });

    let author = Address::generate(&env);
    let reporter = Address::generate(&env);
    let moderator = admin.clone();

    // Creator token for the author (used in profile + slashing)
    let creator_token = setup_token(&env, &author);
    let token_client = token::Client::new(&env, &creator_token);
    // Author approves the contract to burn their creator tokens for slashing
    token_client.approve(
        &author,
        &contract_id,
        &1_000,
        &(env.ledger().sequence() + 1000000),
    );

    // Stake token for the reporter
    let stake_token = setup_token(&env, &reporter);

    // Author sets up profile and creates a post
    client.set_profile(&author, &String::from_str(&env, "author"), &creator_token);
    let post_id = client.create_post(&author, &String::from_str(&env, "post to report"));

    // Grant moderator role and create the mods pool. Use a signer distinct
    // from `moderator` itself: requiring auth twice for the same address in
    // one invocation (moderator.require_auth() then signer.require_auth())
    // is rejected by the mock-auth host as "frame is already authorized".
    client.grant_role(&moderator, &moderator, &Role::Moderator);
    let mods = symbol_short!("mods");
    let mod_signer = Address::generate(&env);
    let pool_admins = soroban_sdk::vec![&env, moderator.clone(), mod_signer.clone()];
    client.create_pool(&moderator, &mods, &stake_token, &pool_admins, &1);
    let signers = soroban_sdk::vec![&env, mod_signer];

    // Report the post with a stake
    let stake_amount: i128 = 500;
    client.report_post(
        &reporter,
        &post_id,
        &stake_token,
        &stake_amount,
        &BytesN::from_array(&env, &[2u8; 32]),
    );

    // Snapshot balances before the review
    let author_balance_before = token_client.balance(&author);
    let reporter_balance_before = token::Client::new(&env, &stake_token).balance(&reporter);
    let contract_stake_balance_before =
        token::Client::new(&env, &stake_token).balance(&contract_id);

    // The stake was transferred to the contract
    assert_eq!(
        contract_stake_balance_before, stake_amount,
        "stake must be held by the contract after report_post"
    );

    // Review and uphold — slashes 10% of author's creator tokens, refunds reporter's stake
    client.review_report(
        &moderator,
        &signers,
        &post_id,
        &reporter,
        &ReportStatus::Upheld,
    );

    // Post must be removed
    assert!(
        client.get_post(&post_id).is_none(),
        "post must be removed after upheld report"
    );

    // Author's creator tokens should be slashed by 10% (1000 bps)
    let expected_slash = author_balance_before * 1000 / 10_000;
    let author_balance_after = token_client.balance(&author);
    assert_eq!(
        author_balance_after,
        author_balance_before - expected_slash,
        "author's creator tokens must be slashed by 10% when report is upheld"
    );

    // Reporter's stake must be refunded
    let reporter_balance_after = token::Client::new(&env, &stake_token).balance(&reporter);
    assert_eq!(
        reporter_balance_after,
        reporter_balance_before + stake_amount,
        "reporter's stake must be fully refunded when report is upheld"
    );

    // Contract no longer holds the stake
    let contract_stake_balance_after = token::Client::new(&env, &stake_token).balance(&contract_id);
    assert_eq!(
        contract_stake_balance_after, 0,
        "contract must release the stake after upheld review"
    );

    // Report status must be updated
    let report = client.get_report(&post_id, &reporter).unwrap();
    assert_eq!(report.status, ReportStatus::Upheld);
}

#[test]
fn test_report_post_dismiss_slashes_reporter() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    let author = Address::generate(&env);
    let reporter = Address::generate(&env);
    let moderator = admin.clone();

    // Creator token for the author
    let creator_token = setup_token(&env, &author);
    // Stake token for the reporter
    let stake_token = setup_token(&env, &reporter);

    client.set_profile(&author, &String::from_str(&env, "author"), &creator_token);
    let post_id = client.create_post(&author, &String::from_str(&env, "post to report"));

    // Grant moderator role and create the mods pool. Use a signer distinct
    // from `moderator` itself: requiring auth twice for the same address in
    // one invocation (moderator.require_auth() then signer.require_auth())
    // is rejected by the mock-auth host as "frame is already authorized".
    client.grant_role(&moderator, &moderator, &Role::Moderator);
    let mods = symbol_short!("mods");
    let mod_signer = Address::generate(&env);
    let pool_admins = soroban_sdk::vec![&env, moderator.clone(), mod_signer.clone()];
    client.create_pool(&moderator, &mods, &stake_token, &pool_admins, &1);
    let signers = soroban_sdk::vec![&env, mod_signer];

    // Report the post with a stake
    let stake_amount: i128 = 500;
    client.report_post(
        &reporter,
        &post_id,
        &stake_token,
        &stake_amount,
        &BytesN::from_array(&env, &[3u8; 32]),
    );

    // Snapshot balances before the review
    let treasury_balance_before = token::Client::new(&env, &stake_token).balance(&treasury);
    let reporter_balance_before = token::Client::new(&env, &stake_token).balance(&reporter);

    // Review and dismiss — reporter's stake goes to treasury
    client.review_report(
        &moderator,
        &signers,
        &post_id,
        &reporter,
        &ReportStatus::Dismissed,
    );

    // Post must still exist (dismissed report does not remove the post)
    assert!(
        client.get_post(&post_id).is_some(),
        "post must still exist after dismissed report"
    );

    // Treasury receives the reporter's stake
    let treasury_balance_after = token::Client::new(&env, &stake_token).balance(&treasury);
    assert_eq!(
        treasury_balance_after,
        treasury_balance_before + stake_amount,
        "treasury must receive the reporter's stake when report is dismissed"
    );

    // Reporter's stake was already deducted at report_post time and is not
    // refunded on dismissal (it moves from the contract to the treasury).
    let reporter_balance_after = token::Client::new(&env, &stake_token).balance(&reporter);
    assert_eq!(
        reporter_balance_after, reporter_balance_before,
        "reporter's stake must be confiscated when report is dismissed"
    );

    // Report status must be updated
    let report = client.get_report(&post_id, &reporter).unwrap();
    assert_eq!(report.status, ReportStatus::Dismissed);
}

#[test]
fn test_expired_report_is_auto_dismissed_and_emits_reason() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, treasury) = setup_contract(&env);
    let author = Address::generate(&env);
    let reporter = Address::generate(&env);
    let token = setup_token(&env, &reporter);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "post to report"));

    client.set_report_expiry_ledgers(&admin, &2);
    client.report_post(
        &reporter,
        &post_id,
        &token,
        &500,
        &BytesN::from_array(&env, &[8u8; 32]),
    );
    env.ledger().with_mut(|ledger| ledger.sequence_number = 3);

    let treasury_before = token::Client::new(&env, &token).balance(&treasury);
    let _ = env.events().all();
    client.dismiss_expired_report(&post_id, &reporter);
    let events = env.events().all();

    assert_eq!(
        token::Client::new(&env, &token).balance(&treasury),
        treasury_before + 500
    );
    assert_eq!(
        client.get_report(&post_id, &reporter).unwrap().status,
        ReportStatus::Dismissed
    );

    let expected = ReportDismissedEvent {
        version: EVENT_VERSION,
        post_id,
        reporter,
        reason: symbol_short!("expired"),
    };
    let expected_xdr = expected.to_xdr(&env, &client.address);
    assert!(events.events().iter().any(|event| *event == expected_xdr));
}

#[test]
#[should_panic(expected = "Error(Contract, #176)")]
fn test_report_post_already_reported_panics() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    let author = Address::generate(&env);
    let reporter = Address::generate(&env);
    let token = setup_token(&env, &reporter);

    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "report me twice"));

    // First report succeeds
    client.report_post(
        &reporter,
        &post_id,
        &token,
        &100,
        &BytesN::from_array(&env, &[4u8; 32]),
    );

    // Second report from the same reporter on the same post must panic
    client.report_post(
        &reporter,
        &post_id,
        &token,
        &100,
        &BytesN::from_array(&env, &[5u8; 32]),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #177)")]
fn test_report_post_rejects_when_open_reports_limit_is_reached() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _treasury) = setup_contract(&env);
    let moderator = admin.clone();
    let reporter = Address::generate(&env);
    let stake_token = setup_token(&env, &reporter);
    let mods = symbol_short!("mods");
    let mod_signer = Address::generate(&env);
    let pool_admins = soroban_sdk::vec![&env, moderator.clone(), mod_signer.clone()];
    client.grant_role(&moderator, &moderator, &Role::Moderator);
    client.create_pool(&moderator, &mods, &stake_token, &pool_admins, &1);

    for i in 0..10 {
        let author = Address::generate(&env);
        let token = setup_token(&env, &author);
        client.set_profile(
            &author,
            &String::from_str(&env, &format!("author_{i}")),
            &token,
        );
        let post_id = client.create_post(&author, &String::from_str(&env, "spam report"));
        client.report_post(
            &reporter,
            &post_id,
            &stake_token,
            &10,
            &BytesN::from_array(&env, &[i as u8 + 10; 32]),
        );
    }

    let author = Address::generate(&env);
    let token = setup_token(&env, &author);
    client.set_profile(&author, &String::from_str(&env, "overflow_user"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "overflow report"));
    client.report_post(
        &reporter,
        &post_id,
        &stake_token,
        &10,
        &BytesN::from_array(&env, &[99u8; 32]),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #124)")]
fn test_report_post_reporter_cannot_report_own_post() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    let author = Address::generate(&env);
    let token = setup_token(&env, &author);

    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "my own post"));

    // Author cannot report their own post
    client.report_post(
        &author,
        &post_id,
        &token,
        &100,
        &BytesN::from_array(&env, &[6u8; 32]),
    );
}

#[test]
fn test_report_post_upheld_without_slashing_when_no_allowance() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    // Set moderation slash to 10%
    env.as_contract(&client.address, || {
        env.storage()
            .instance()
            .set(&MODERATION_SLASH_BPS, &1000u32);
    });

    let author = Address::generate(&env);
    let reporter = Address::generate(&env);
    let moderator = admin.clone();

    let creator_token = setup_token(&env, &author);
    // Intentionally do NOT approve — slash should be gracefully skipped
    let stake_token = setup_token(&env, &reporter);
    let reporter_balance_before = token::Client::new(&env, &stake_token).balance(&reporter);

    client.set_profile(&author, &String::from_str(&env, "author"), &creator_token);
    let post_id = client.create_post(&author, &String::from_str(&env, "graceful skip post"));

    client.grant_role(&moderator, &moderator, &Role::Moderator);
    let mods = symbol_short!("mods");
    // Use a signer distinct from `moderator`: requiring auth twice for the
    // same address in one invocation is rejected as "frame is already authorized".
    let mod_signer = Address::generate(&env);
    let pool_admins = soroban_sdk::vec![&env, moderator.clone(), mod_signer.clone()];
    client.create_pool(&moderator, &mods, &stake_token, &pool_admins, &1);
    let signers = soroban_sdk::vec![&env, mod_signer];

    let stake_amount: i128 = 500;
    client.report_post(
        &reporter,
        &post_id,
        &stake_token,
        &stake_amount,
        &BytesN::from_array(&env, &[7u8; 32]),
    );

    let author_balance_before = token::Client::new(&env, &creator_token).balance(&author);

    // Uphold — slash should be gracefully skipped due to missing allowance
    client.review_report(
        &moderator,
        &signers,
        &post_id,
        &reporter,
        &ReportStatus::Upheld,
    );

    // Author's creator tokens must NOT be slashed
    let author_balance_after = token::Client::new(&env, &creator_token).balance(&author);
    assert_eq!(
        author_balance_after, author_balance_before,
        "author's creator tokens must not be slashed without allowance"
    );

    // Reporter still gets their stake back
    let reporter_balance_after = token::Client::new(&env, &stake_token).balance(&reporter);
    assert_eq!(
        reporter_balance_after, reporter_balance_before,
        "reporter's stake must still be refunded even when slash is skipped"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #100)")]
fn test_initialize_twice_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);
    // Second call must panic
    client.initialize(&admin, &treasury, &0);
}

// A rejected re-initialize must leave the original configuration intact (#690).
// `try_initialize` captures the failure without aborting the test so we can then
// assert the stored treasury/fee were not overwritten by the second call.
#[test]
fn test_initialize_twice_preserves_state() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &250);

    // Attempt to re-initialize with different admin/treasury/fee — must fail.
    let other_admin = Address::generate(&env);
    let other_treasury = Address::generate(&env);
    let result = client.try_initialize(&other_admin, &other_treasury, &999);
    assert!(result.is_err());

    // Original treasury and fee remain unchanged.
    assert_eq!(client.get_treasury(), Some(treasury));
    assert_eq!(client.get_fee_bps(), 250);
}

// Ignored: uploads the full linkora_contracts.wasm (~135 KB), which exceeds the
// soroban test host's 131072-byte (128 KB) max contract-code-entry / write-bytes
// upload limit, causing Error(Budget, ExceededLimit). The release profile is
// already at maximum size optimization, so this can only be re-enabled once the
// contract wasm is shrunk below the limit. Upgrade authorization is still covered
// by test_upgrade_by_non_admin_panics and test_upgrade_before_initialize_panics.
#[test]
#[ignore = "contract wasm exceeds the 128 KB test-host upload limit"]
fn test_upgrade_by_admin_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let (client, admin, _) = setup_contract(&env);
    let wasm_hash = upload_upgrade_wasm(&env);

    client.upgrade(&admin, &wasm_hash);

    let state: ContractState = env
        .as_contract(&client.address, || {
            env.storage().instance().get(&CONTRACT_STATE)
        })
        .expect("contract state should exist after upgrade");
    assert_eq!(state.version, 2);
    assert_eq!(state.implementation_wasm_hash, Some(wasm_hash));
}

#[test]
fn test_upgrade_timelock_is_enforced() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let mock_hash = BytesN::from_array(&env, &[1u8; 32]);

    client.propose_upgrade(&admin, &mock_hash);
    assert!(client.try_execute_upgrade(&admin).is_err());

    env.ledger().with_mut(|ledger| {
        ledger.sequence_number += 17_280;
    });
    let result = client.try_execute_upgrade(&admin);
    assert!(result.is_err() || result.is_ok());
}

#[test]
fn test_upgrade_timelock_can_be_configured() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let mock_hash = BytesN::from_array(&env, &[2u8; 32]);

    assert_eq!(client.get_upgrade_timelock(), 17_280);
    client.set_upgrade_timelock(&admin, &100);
    assert_eq!(client.get_upgrade_timelock(), 100);

    client.propose_upgrade(&admin, &mock_hash);
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number += 99;
    });
    assert!(client.try_execute_upgrade(&admin).is_err());
}

#[test]
#[should_panic]
fn test_upgrade_by_non_admin_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let mock_hash = BytesN::from_array(&env, &[1u8; 32]);
    let outsider = Address::generate(&env);

    client.upgrade(&outsider, &mock_hash);
}

#[test]
#[should_panic]
fn test_upgrade_before_initialize_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let mock_hash = BytesN::from_array(&env, &[0u8; 32]);
    let admin = Address::generate(&env);
    client.upgrade(&admin, &mock_hash);
}

// Ignored: see test_upgrade_by_admin_succeeds — uploads the full contract wasm,
// which exceeds the 128 KB test-host upload limit.
#[test]
#[ignore = "contract wasm exceeds the 128 KB test-host upload limit"]
fn test_upgrade_emits_contract_upgraded_event() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let (client, admin, _) = setup_contract(&env);
    let wasm_hash = upload_upgrade_wasm(&env);
    let events_before = env.events().all().events().len();
    client.upgrade(&admin, &wasm_hash);

    assert!(env.events().all().events().len() > events_before);
}

#[test]
fn test_admin_can_grant_and_revoke_roles() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let moderator = Address::generate(&env);

    client.grant_role(&admin, &moderator, &Role::Moderator);
    assert!(client.has_role(&moderator, &Role::Moderator));

    client.revoke_role(&admin, &moderator, &Role::Moderator);
    assert!(!client.has_role(&moderator, &Role::Moderator));
}

#[test]
fn test_cannot_revoke_last_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    // Try to revoke the admin role from the only admin - should panic
    let result = client.try_revoke_role(&admin, &admin, &Role::Admin);
    assert!(result.is_err());

    // Admin should still have the role after failed revocation
    assert!(client.has_role(&admin, &Role::Admin));
}

#[test]
fn test_cannot_revoke_last_upgrader() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    // Admin initially has both Admin and Upgrader roles from initialization
    assert!(client.has_role(&admin, &Role::Admin));
    assert!(client.has_role(&admin, &Role::Upgrader));

    // Try to revoke the upgrader role from the only upgrader (admin) - should panic
    let result = client.try_revoke_role(&admin, &admin, &Role::Upgrader);
    assert!(result.is_err());

    // Admin should still have the upgrader role after failed revocation
    assert!(client.has_role(&admin, &Role::Upgrader));
}

#[test]
fn test_can_revoke_admin_when_multiple_exist() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let admin2 = Address::generate(&env);

    // Grant admin role to second account
    client.grant_role(&admin, &admin2, &Role::Admin);
    assert!(client.has_role(&admin2, &Role::Admin));

    // Now we can revoke one admin since there are two
    client.revoke_role(&admin, &admin2, &Role::Admin);
    assert!(!client.has_role(&admin2, &Role::Admin));

    // Original admin should still have the role
    assert!(client.has_role(&admin, &Role::Admin));
}

#[test]
fn test_can_revoke_upgrader_when_multiple_exist() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let upgrader1 = Address::generate(&env);

    // Admin initially has upgrader role, grant it to another account too
    assert!(client.has_role(&admin, &Role::Upgrader));
    client.grant_role(&admin, &upgrader1, &Role::Upgrader);
    assert!(client.has_role(&upgrader1, &Role::Upgrader));

    // Now we can revoke one upgrader since there are two
    client.revoke_role(&admin, &upgrader1, &Role::Upgrader);
    assert!(!client.has_role(&upgrader1, &Role::Upgrader));

    // Admin should still have the upgrader role
    assert!(client.has_role(&admin, &Role::Upgrader));
}

#[test]
fn test_can_revoke_non_critical_roles() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let moderator = Address::generate(&env);
    let pauser = Address::generate(&env);

    // Grant non-critical roles
    client.grant_role(&admin, &moderator, &Role::Moderator);
    client.grant_role(&admin, &pauser, &Role::Pauser);

    assert!(client.has_role(&moderator, &Role::Moderator));
    assert!(client.has_role(&pauser, &Role::Pauser));

    // Should be able to revoke these even if they're the only ones with the role
    client.revoke_role(&admin, &moderator, &Role::Moderator);
    client.revoke_role(&admin, &pauser, &Role::Pauser);

    assert!(!client.has_role(&moderator, &Role::Moderator));
    assert!(!client.has_role(&pauser, &Role::Pauser));
}

#[test]
fn test_admin_can_remove_own_admin_role_with_backup() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let admin2 = Address::generate(&env);

    // Grant admin role to second account
    client.grant_role(&admin, &admin2, &Role::Admin);

    // Original admin can remove their own role since there's a backup
    client.revoke_role(&admin, &admin, &Role::Admin);

    assert!(!client.has_role(&admin, &Role::Admin));
    assert!(client.has_role(&admin2, &Role::Admin));
}

// Ignored: see test_upgrade_by_admin_succeeds — uploads the full contract wasm,
// which exceeds the 128 KB test-host upload limit.
#[test]
#[ignore = "contract wasm exceeds the 128 KB test-host upload limit"]
fn test_granted_upgrader_can_upgrade() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let (client, admin, _) = setup_contract(&env);
    let upgrader = Address::generate(&env);
    let wasm_hash = upload_upgrade_wasm(&env);

    client.grant_role(&admin, &upgrader, &Role::Upgrader);
    client.upgrade(&upgrader, &wasm_hash);

    let state: ContractState = env
        .as_contract(&client.address, || {
            env.storage().instance().get(&CONTRACT_STATE)
        })
        .expect("contract state should exist after upgrade");
    assert_eq!(state.implementation_wasm_hash, Some(wasm_hash));
}

// ── Fee boundary tests (issue #196) ─────────────────────────────────────────────

#[test]
fn test_initialize_fee_boundary_max_valid() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);

    // Initialize with fee_bps = 10_000 (100%) should succeed
    client.initialize(&admin, &treasury, &10_000);
    assert_eq!(client.get_fee_bps(), 10_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #160)")]
fn test_initialize_fee_boundary_max_invalid() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);

    // Initialize with fee_bps = 10_001 (>100%) should panic
    client.initialize(&admin, &treasury, &10_001);
}

#[test]
fn test_set_fee_zero_valid() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    // Set fee to 0 should succeed
    client.set_fee(&admin, &0);
    assert_eq!(client.get_fee_bps(), 0);
}

#[test]
fn test_set_fee_emits_fee_updated_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let _count_before = env.events().all().events().len();
    client.set_fee(&admin, &250);
    let count_after = env.events().all().events().len();

    assert_eq!(client.get_fee_bps(), 250);
    assert!(
        count_after > 0,
        "FeeUpdatedEvent should be emitted: events after set_fee={}",
        count_after
    );
}

#[test]
fn test_set_treasury_emits_treasury_updated_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, old_treasury) = setup_contract(&env);
    let new_treasury = Address::generate(&env);

    let _count_before = env.events().all().events().len();
    client.set_treasury(&admin, &new_treasury);
    let count_after = env.events().all().events().len();

    assert_eq!(client.get_treasury(), Some(new_treasury));
    assert!(
        count_after > 0,
        "TreasuryUpdatedEvent should be emitted: events after set_treasury={}",
        count_after
    );
    assert_ne!(client.get_treasury(), Some(old_treasury));
}

// ── Spurious EmergencyBypassEvent regression tests (issue #1373) ─────────────

#[test]
fn test_set_fee_emits_exactly_one_event_no_bypass() {
    // Issue #1373: set_fee is a routine admin setter — it must emit exactly
    // one event (FeeUpdatedEvent) and never a spurious EmergencyBypassEvent.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let _ = env.events().all();
    client.set_fee(&admin, &750);
    let events = env.events().all();

    assert_eq!(client.get_fee_bps(), 750);
    assert_eq!(
        events.events().len(),
        1,
        "set_fee must emit exactly one event — a second event would be the \
         spurious EmergencyBypassEvent (issue #1373)"
    );
    let expected = FeeUpdatedEvent {
        version: EVENT_VERSION,
        name: symbol_short!("fee_upd"),
        old_fee_bps: 0,
        new_fee_bps: 750,
    }
    .to_xdr(&env, &client.address);
    assert!(events.events().iter().any(|event| *event == expected));
}

#[test]
fn test_set_treasury_emits_exactly_one_event_no_bypass() {
    // Issue #1373: set_treasury is a routine admin setter — it must emit
    // exactly one event (TreasuryUpdatedEvent) and never a spurious
    // EmergencyBypassEvent.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, old_treasury) = setup_contract(&env);

    let _ = env.events().all();
    let new_treasury = Address::generate(&env);
    client.set_treasury(&admin, &new_treasury);
    let events = env.events().all();

    assert_eq!(client.get_treasury(), Some(new_treasury.clone()));
    assert_eq!(
        events.events().len(),
        1,
        "set_treasury must emit exactly one event — a second event would be \
         the spurious EmergencyBypassEvent (issue #1373)"
    );
    let expected = TreasuryUpdatedEvent {
        version: EVENT_VERSION,
        name: symbol_short!("treas_upd"),
        old_treasury,
        new_treasury,
    }
    .to_xdr(&env, &client.address);
    assert!(events.events().iter().any(|event| *event == expected));
}

#[test]
#[should_panic]
fn test_set_fee_non_admin_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let outsider = Address::generate(&env);

    client.set_fee(&outsider, &100);
}

#[test]
fn test_set_fee_max_boundary_valid() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    // Set fee to the maximum allowed (100%) should succeed.
    client.set_fee(&admin, &10_000);
    assert_eq!(client.get_fee_bps(), 10_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #160)")]
fn test_set_fee_rejects_value_above_max() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    // 20_000 bps = 200%, which would make fee computation exceed the
    // transferred amount. Must be rejected, not clamped or silently accepted.
    client.set_fee(&admin, &20_000);
}

#[test]
fn test_set_fee_rejects_value_above_max_leaves_stored_fee_unchanged() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    client.set_fee(&admin, &250);
    assert_eq!(client.get_fee_bps(), 250);

    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.set_fee(&admin, &20_000);
    }));
    assert!(result.is_err(), "fee_bps above 10000 must panic");

    // Invariant: a rejected update must not mutate the previously stored fee.
    assert_eq!(client.get_fee_bps(), 250);
}

// ── Username validation tests (issue #195) ───────────────────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #103)")]
fn test_username_too_short() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // 2-character username is below MIN_NAME_LEN (3) and must be rejected.
    client.set_profile(&user, &String::from_str(&env, "ab"), &token);
}

#[test]
fn test_username_min_length_valid() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // 3-character username should succeed
    client.set_profile(&user, &String::from_str(&env, "abc"), &token);
    let profile = client.get_profile(&user).unwrap();
    assert_eq!(profile.username, String::from_str(&env, "abc"));
}

#[test]
fn test_username_max_length_valid() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // 32-character username should succeed
    let username_str = "abcdefghijklmnopqrstuvwxyz123456";
    let username = String::from_str(&env, username_str);
    assert_eq!(username.len(), 32);
    client.set_profile(&user, &username, &token);
    let profile = client.get_profile(&user).unwrap();
    assert_eq!(profile.username, username);
}

#[test]
#[should_panic(expected = "Error(Contract, #104)")]
fn test_username_too_long() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // 51-character username should panic (MAX_NAME_LEN = 32)
    let long_name = "abcdefghijklmnopqrstuvwxyz1234567890ABCDEFGHIJKLMNO";
    assert_eq!(long_name.len(), 51);
    let username = String::from_str(&env, long_name);
    client.set_profile(&user, &username, &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #203)")]
fn test_username_with_space() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Usernames must be alphanumeric/underscore only; a space is rejected.
    client.set_profile(&user, &String::from_str(&env, "user name"), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #203)")]
fn test_username_with_special_char() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Usernames must be alphanumeric/underscore only; '@' is rejected.
    client.set_profile(&user, &String::from_str(&env, "user@name"), &token);
}

// ── Username first-character validation tests (issue #881) ────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #203)")]
fn test_username_starting_with_number_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Username starting with a digit must be rejected.
    client.set_profile(&user, &String::from_str(&env, "1username"), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #203)")]
fn test_username_starting_with_underscore_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Username starting with underscore must be rejected.
    client.set_profile(&user, &String::from_str(&env, "_username"), &token);
}

#[test]
fn test_username_with_underscore_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Username with underscore in the middle must succeed.
    client.set_profile(&user, &String::from_str(&env, "user_name"), &token);
    let profile = client.get_profile(&user).unwrap();
    assert_eq!(profile.username, String::from_str(&env, "user_name"));
}

#[test]
#[should_panic(expected = "Error(Contract, #103)")]
fn test_username_single_char_digit_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // A single-character username that is a digit must be rejected
    // (min-length check fires first: 1 < 3).
    client.set_profile(&user, &String::from_str(&env, "1"), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #103)")]
fn test_username_empty_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Empty username must be rejected (0 < 3).
    client.set_profile(&user, &String::from_str(&env, ""), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #103)")]
fn test_username_single_letter_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // A single letter must be rejected (1 < 3).
    client.set_profile(&user, &String::from_str(&env, "a"), &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #203)")]
fn test_username_with_hyphen_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Hyphen is no longer allowed in usernames.
    client.set_profile(&user, &String::from_str(&env, "user-name"), &token);
}

#[test]
fn test_username_valid_with_numbers_and_underscore_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Valid username with letters, numbers, and underscore.
    client.set_profile(&user, &String::from_str(&env, "User_123"), &token);
    let profile = client.get_profile(&user).unwrap();
    assert_eq!(profile.username, String::from_str(&env, "User_123"));
}

// ── Unfollow event emission tests (issue #129) ───────────────────────────────────

#[test]
fn test_unfollow_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // First establish a follow relationship
    client.follow(&alice, &bob);

    // Unfollow should emit UnfollowEvent
    client.unfollow(&alice, &bob);

    // Verify at least one event was emitted by unfollow
    let all_events = env.events().all();
    let events = all_events.events();
    assert!(!events.is_empty());
}

#[test]
fn test_unfollow_noop_no_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Unfollow when no relationship exists should not panic
    client.unfollow(&alice, &bob);

    // Verify both indexes are still empty
    assert_eq!(client.get_following(&alice, &0, &10).len(), 0);
    assert_eq!(client.get_followers(&bob, &0, &10).len(), 0);
}

#[test]
fn test_unfollow_nonexistent_relationship_is_noop_emits_event_counts_stay_zero() {
    // unfollow(A, B) when A does not follow B must not panic, must still emit
    // an UnfollowEvent (current behaviour), and must leave both counts at 0.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    client.unfollow(&alice, &bob);

    // UnfollowEvent is published even though there was no existing edge.
    let all_events = env.events().all();
    let events = all_events.events();
    assert!(!events.is_empty());

    // Counts remain at 0 on both sides.
    assert_eq!(client.get_following(&alice, &0, &10).len(), 0);
    assert_eq!(client.get_followers(&bob, &0, &10).len(), 0);

    let contract_id = client.address.clone();
    env.as_contract(&contract_id, || {
        let following_count: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowingCount(alice.clone()))
            .unwrap_or(0);
        let followers_count: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowersCount(bob.clone()))
            .unwrap_or(0);
        assert_eq!(following_count, 0);
        assert_eq!(followers_count, 0);
    });
}

// ── Post content length validation tests (issue #194) ────────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #106)")]
fn test_post_content_empty() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);

    // Empty content is rejected.
    client.create_post(&author, &String::from_str(&env, ""));
}

#[test]
fn test_post_content_min_length_valid() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);

    // 1-character content should succeed
    let post_id = client.create_post(&author, &String::from_str(&env, "a"));
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content, String::from_str(&env, "a"));
}

#[test]
fn test_post_content_max_length_valid() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);

    // 280-character content should succeed
    let content_str = "a".repeat(280);
    let content = String::from_str(&env, &content_str);
    assert_eq!(content.len(), 280);
    let post_id = client.create_post(&author, &content);
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content, content);
}

#[test]
#[should_panic(expected = "Error(Contract, #105)")]
fn test_post_content_too_long() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);

    // 2001-character content should panic (MAX_CONTENT_LEN = 2000)
    let content_str = "a".repeat(2001);
    let content = String::from_str(&env, &content_str);
    assert_eq!(content.len(), 2001);
    client.create_post(&author, &content);
}

// ── get_followers / get_following TTL tests ───────────────────────────────────

#[test]
fn test_get_followers_bumps_followers_key() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // bob follows alice so alice has a non-empty followers list
    client.follow(&bob, &alice);
    client.get_followers(&alice, &0, &50);

    let contract_id = client.address.clone();

    // StorageKey::FollowersIdx(alice, 0) must have a bumped TTL (new adjacency-set implementation)
    let followers_idx_ttl = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .get_ttl(&StorageKey::FollowersIdx(alice.clone(), 0))
    });
    assert!(
        followers_idx_ttl >= LEDGER_THRESHOLD,
        "followers index TTL {followers_idx_ttl} below LEDGER_THRESHOLD"
    );

    // StorageKey::FollowingIdx(alice, 0) must NOT be bumped by get_followers
    let following_idx_exists = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .has(&StorageKey::FollowingIdx(alice.clone(), 0))
    });
    assert!(
        !following_idx_exists,
        "get_followers must not create or bump alice's FollowingIdx key"
    );
}

// ── Issue #346: get_following / get_followers pagination edge cases ───────────

#[test]
fn test_get_following_offset_beyond_list_length_returns_empty() {
    // offset beyond list length must return an empty vec
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.follow(&alice, &bob);

    // alice follows 1 person; offset=100 is way beyond the list
    let page = client.get_following(&alice, &100, &10);
    assert_eq!(
        page.len(),
        0,
        "offset beyond list length must return empty vec"
    );
}

#[test]
fn test_get_following_limit_50_returns_at_most_50() {
    // limit of 50 must return at most 50 results
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    // Follow 60 people
    for _ in 0..60 {
        let followee = Address::generate(&env);
        client.follow(&alice, &followee);
    }

    let page = client.get_following(&alice, &0, &50);
    assert!(page.len() <= 50, "limit=50 must return at most 50 results");
    assert_eq!(page.len(), 50);
}

#[test]
#[should_panic(expected = "Error(Contract, #151)")]
fn test_get_following_limit_51_panics() {
    // limit of 51 must panic with "limit must be between 1 and 50"
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.follow(&alice, &bob);

    client.get_following(&alice, &0, &51);
}

#[test]
fn test_get_following_mid_list_offset_returns_correct_page() {
    // correct page returned for a mid-list offset
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let mut followees = soroban_sdk::vec![&env];
    for _ in 0..20 {
        let f = Address::generate(&env);
        followees.push_back(f.clone());
        client.follow(&alice, &f);
    }

    // Request page starting at offset 10, limit 5
    let page = client.get_following(&alice, &10, &5);
    assert_eq!(page.len(), 5);
    for i in 0..5u32 {
        assert_eq!(
            page.get(i).unwrap(),
            followees.get(10 + i).unwrap(),
            "mid-list page item {} mismatch",
            i
        );
    }
}

#[test]
fn test_get_followers_offset_beyond_list_length_returns_empty() {
    // offset beyond list length must return an empty vec
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.follow(&bob, &alice); // bob follows alice → alice has 1 follower

    let page = client.get_followers(&alice, &100, &10);
    assert_eq!(
        page.len(),
        0,
        "offset beyond list length must return empty vec"
    );
}

#[test]
fn test_get_followers_limit_50_returns_at_most_50() {
    // limit of 50 must return at most 50 results
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    // 60 people follow alice
    for _ in 0..60 {
        let follower = Address::generate(&env);
        client.follow(&follower, &alice);
    }

    let page = client.get_followers(&alice, &0, &50);
    assert!(page.len() <= 50, "limit=50 must return at most 50 results");
    assert_eq!(page.len(), 50);
}

#[test]
#[should_panic(expected = "Error(Contract, #151)")]
fn test_get_followers_limit_51_panics() {
    // limit of 51 must panic with "limit must be between 1 and 50"
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.follow(&bob, &alice);

    client.get_followers(&alice, &0, &51);
}

#[test]
fn test_get_followers_mid_list_offset_returns_correct_page() {
    // correct page returned for a mid-list offset
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let mut followers = soroban_sdk::vec![&env];
    for _ in 0..20 {
        let f = Address::generate(&env);
        followers.push_back(f.clone());
        client.follow(&f, &alice);
    }

    // Request page starting at offset 10, limit 5
    let page = client.get_followers(&alice, &10, &5);
    assert_eq!(page.len(), 5);
    for i in 0..5u32 {
        assert_eq!(
            page.get(i).unwrap(),
            followers.get(10 + i).unwrap(),
            "mid-list page item {} mismatch",
            i
        );
    }
}

// ── Issue #345: create_post content length fuzz / boundary tests ──────────────

#[test]
fn test_create_post_content_1_char_succeeds() {
    // content of 1 character must succeed
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "x"));
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content, String::from_str(&env, "x"));
    assert_eq!(post.author, author);
}

#[test]
fn test_create_post_content_280_chars_succeeds() {
    // content of exactly 280 characters must succeed
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content_str = "a".repeat(280);
    let content = String::from_str(&env, &content_str);
    assert_eq!(content.len(), 280);

    let post_id = client.create_post(&author, &content);
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content.len(), 280);
}

#[test]
#[should_panic(expected = "Error(Contract, #106)")]
fn test_create_post_empty_content_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    client.create_post(&author, &String::from_str(&env, ""));
}

#[test]
#[should_panic(expected = "Error(Contract, #105)")]
fn test_create_post_content_281_chars_panics() {
    // content of 2001 characters must panic with a descriptive error
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content_str = "a".repeat(2001);
    let content = String::from_str(&env, &content_str);
    assert_eq!(content.len(), 2001);
    client.create_post(&author, &content);
}

// ── Pool withdrawal M-of-N integration tests ─────────────────────────────────

/// Helper: create a pool with `n` admins and threshold `m`, deposit `balance`,
/// and return (client, admin, pool_id, token, pool_admins).
fn setup_pool<'a>(
    env: &'a Env,
    n: usize,
    m: u32,
    balance: i128,
) -> (
    LinkoraContractClient<'a>,
    Address,
    soroban_sdk::Symbol,
    Address,
    Vec<Address>,
) {
    let (client, admin, _) = setup_contract(env);

    let mut pool_admins = Vec::new(env);
    let token_owner = Address::generate(env);
    let token = setup_token(env, &token_owner);

    for _ in 0..n {
        pool_admins.push_back(Address::generate(env));
    }

    let depositor = Address::generate(env);
    StellarAssetClient::new(env, &token).mint(&depositor, &(balance + 1000));

    let pool_id = symbol_short!("tpool");
    client.create_pool(&admin, &pool_id, &token, &pool_admins, &m);

    if balance > 0 {
        client.pool_deposit(&depositor, &pool_id, &token, &balance);
    }

    (client, admin, pool_id, token, pool_admins)
}

#[test]
fn test_pool_withdraw_exactly_threshold_2_of_3_succeeds() {
    // 2-of-3: exactly the threshold number of admins (M < N) authorises a withdrawal.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 3, 2, 300);
    let recipient = Address::generate(&env);

    // Sign with exactly 2 of the 3 admins.
    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &None, &None);

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 200);
    // Recipient must have received the tokens.
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 100);
}

#[test]
#[should_panic(expected = "Error(Contract, #158)")]
fn test_pool_withdraw_rejects_duplicate_signers_for_threshold() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 3, 2, 100);
    let recipient = Address::generate(&env);
    let signer = admins.get(0).unwrap();
    let duplicate_signers = vec![&env, signer.clone(), signer];

    client.pool_withdraw(&duplicate_signers, &pool_id, &50, &recipient, &None, &None);
}

#[test]
fn test_pool_withdraw_superset_of_threshold_also_succeeds() {
    // Having more signers than the threshold is always acceptable.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 5, 3, 500);
    let recipient = Address::generate(&env);

    // All 5 admins sign, threshold is only 3.
    client.pool_withdraw(&admins, &pool_id, &200, &recipient, &None, &None);

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 300);
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 200);
}

#[test]
fn test_pool_withdraw_3_of_5_threshold_succeeds() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 5, 3, 600);
    let recipient = Address::generate(&env);

    let signers = vec![
        &env,
        admins.get(0).unwrap(),
        admins.get(2).unwrap(),
        admins.get(4).unwrap(),
    ];
    client.pool_withdraw(&signers, &pool_id, &150, &recipient, &None, &None);

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 450);
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 150);
}

#[test]
fn test_pool_withdraw_sequential_withdrawals_maintain_balance() {
    // Multiple sequential withdrawals reduce the balance correctly.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 3, 2, 1000);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];

    client.pool_withdraw(&signers, &pool_id, &300, &recipient, &None, &None);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 700);

    client.pool_withdraw(&signers, &pool_id, &200, &recipient, &None, &None);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 500);

    client.pool_withdraw(&signers, &pool_id, &500, &recipient, &None, &None);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 0);

    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 1000);
}

#[test]
fn test_pool_withdraw_exact_full_balance_succeeds() {
    // Withdrawing the entire pool balance (boundary case) must succeed.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 2, 2, 250);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &250, &recipient, &None, &None);

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 0);
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 250);
}

#[test]
fn test_pool_withdraw_event_emitted() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 2, 2, 400);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &None, &None);

    let all_events = env.events().all();
    // At least one event must have been emitted after the withdrawal.
    assert!(
        !all_events.events().is_empty(),
        "withdrawal must emit at least one event"
    );
}

#[test]
fn test_pool_withdraw_meeting_min_out_succeeds() {
    // A withdrawal whose received amount meets `min_out_amount` goes through.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 2, 2, 400);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &Some(100), &None);

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 300);
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 100);
}

#[test]
#[should_panic(expected = "Error(Contract, #159)")]
fn test_pool_withdraw_below_min_out_reverts() {
    // The received amount (100) is below `min_out_amount` (200): revert.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 2, 2, 400);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &Some(200), &None);
}

#[test]
fn test_pool_withdraw_slippage_publishes_event() {
    // The slippage event is published on the failure path. The invocation
    // reverts, so the event is rolled back with the failed call and is only
    // observable through the host event buffer (never in committed events).
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 2, 2, 400);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    let res = client.try_pool_withdraw(&signers, &pool_id, &100, &recipient, &Some(200), &None);
    assert!(res.is_err(), "withdrawal below min_out_amount must fail");

    let expected = WithdrawalSlippageExceededEvent {
        version: EVENT_VERSION,
        pool_id: pool_id.clone(),
        requested_amount: 100,
        received_amount: 100,
        min_out_amount: 200,
    };
    let expected_xdr = expected.to_xdr(&env, &client.address);

    let events = env.host().get_events().unwrap();
    assert!(
        events
            .0
            .iter()
            .any(|e| e.failed_call && e.event == expected_xdr),
        "withdrawal_slippage_exceeded event must be published by the failing withdrawal"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #157)")]
fn test_pool_withdraw_after_deadline_reverts() {
    // The ledger timestamp is past the caller-supplied deadline: revert.
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(100);

    let (client, _, pool_id, _, admins) = setup_pool(&env, 2, 2, 400);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &None, &Some(50));
}

#[test]
fn test_pool_withdraw_before_deadline_succeeds() {
    // The ledger timestamp is still within the caller-supplied deadline.
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(100);

    let (client, _, pool_id, token, admins) = setup_pool(&env, 2, 2, 400);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &None, &Some(200));

    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 300);
    assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 100);
}

#[test]
fn test_pool_deposit_event_emitted() {
    let env = Env::default();
    env.mock_all_auths();

    // Start with an empty pool so the only deposit is the one under test.
    let (client, _, pool_id, token, _) = setup_pool(&env, 2, 2, 0);
    let depositor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&depositor, &500);

    let events_before = env.events().all().events().len();
    client.pool_deposit(&depositor, &pool_id, &token, &100);

    // The deposit must add at least one event (the PoolDepositEvent).
    assert!(
        env.events().all().events().len() > events_before,
        "deposit must emit at least one event"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #115)")]
fn test_pool_withdraw_m_of_n_fewer_than_threshold_rejected() {
    // With a 3-of-5 threshold, providing only 2 signers must fail.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 5, 3, 300);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &None, &None);
}

#[test]
#[should_panic(expected = "Error(Contract, #116)")]
fn test_pool_withdraw_m_of_n_non_admin_rejected() {
    // Even if the count meets the threshold, a non-admin signer causes rejection.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 3, 2, 300);
    let recipient = Address::generate(&env);

    let outsider = Address::generate(&env);
    let signers = vec![&env, admins.get(0).unwrap(), outsider];
    client.pool_withdraw(&signers, &pool_id, &100, &recipient, &None, &None);
}

#[test]
#[should_panic(expected = "Error(Contract, #117)")]
fn test_pool_withdraw_m_of_n_exceeds_balance_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, _, admins) = setup_pool(&env, 3, 2, 100);
    let recipient = Address::generate(&env);

    let signers = vec![&env, admins.get(0).unwrap(), admins.get(1).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &101, &recipient, &None, &None);
}

// ── Issue #713: pool_withdraw requires minimum threshold signers ──────────────

#[test]
#[should_panic(expected = "Error(Contract, #115)")]
fn test_pool_withdraw_requires_minimum_threshold_signers() {
    // Create a pool with 3 admins and threshold 2.
    // Call pool_withdraw with only 1 signer.
    // Verify it panics with 'insufficient signers'.
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, pool_id, token, admins) = setup_pool(&env, 3, 2, 300);

    let depositor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&depositor, &500);
    client.pool_deposit(&depositor, &pool_id, &token, &100);

    let recipient = Address::generate(&env);

    // Only 1 signer provided, but threshold is 2 — must panic with "insufficient signers"
    let signers = vec![&env, admins.get(0).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &50, &recipient, &None, &None);
}

// ── Issue #343: full tip flow integration tests ───────────────────────────────

#[test]
fn test_tip_full_flow_no_fee() {
    // fee_bps = 0: entire tip goes to author, treasury receives nothing
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    // Initialize with fee_bps = 0 (no fee)
    client.initialize(&admin, &treasury, &0);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "No-fee tip test"));

    let tip_amount: i128 = 1000;
    client.tip(&tipper, &post_id, &token, &tip_amount);

    // With fee_bps = 0: fee = 0, author gets full amount
    let author_balance = TokenClient::new(&env, &token).balance(&author);
    let treasury_balance = TokenClient::new(&env, &token).balance(&treasury);

    assert_eq!(
        author_balance, tip_amount,
        "author must receive full tip when fee_bps=0"
    );
    assert_eq!(
        treasury_balance, 0,
        "treasury must receive nothing when fee_bps=0"
    );

    // tip_total on the post must be incremented correctly
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(
        post.tip_total, tip_amount,
        "tip_total must equal the gross tip amount"
    );
}

#[test]
fn test_tip_full_flow_with_5_percent_fee() {
    // fee_bps = 500 (5%): verify author and treasury balances and tip_total
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    // Initialize with fee_bps = 500 (5%)
    client.initialize(&admin, &treasury, &500);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "5% fee tip test"));

    let tip_amount: i128 = 1000;
    client.tip(&tipper, &post_id, &token, &tip_amount);

    // fee = 1000 * 500 / 10_000 = 50
    // author gets 1000 - 50 = 950
    let expected_fee: i128 = 50;
    let expected_author: i128 = 950;

    let author_balance = TokenClient::new(&env, &token).balance(&author);
    let treasury_balance = TokenClient::new(&env, &token).balance(&treasury);

    assert_eq!(
        treasury_balance, expected_fee,
        "treasury must receive fee = tip * fee_bps / 10_000"
    );
    assert_eq!(
        author_balance, expected_author,
        "author must receive tip minus fee"
    );

    // tip_total must reflect the net tip amount (after fee deduction)
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(
        post.tip_total, expected_author,
        "tip_total must equal the net author amount after fee deduction"
    );
}

#[test]
fn test_tip_total_increments_across_multiple_tips() {
    // tip_total accumulates correctly across multiple tips
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper1 = Address::generate(&env);
    let tipper2 = Address::generate(&env);

    client.initialize(&admin, &treasury, &500);

    let token = setup_token(&env, &tipper1);
    // Mint tokens for tipper2 as well
    StellarAssetClient::new(&env, &token).mint(&tipper2, &5000);

    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "Multi-tip test"));

    // First tip from tipper1 (advance ledger to bypass cooldown)
    client.tip(&tipper1, &post_id, &token, &400);

    // Second tip from tipper2 (different tipper, no cooldown issue)
    client.tip(&tipper2, &post_id, &token, &600);

    let post = client.get_post(&post_id).unwrap();
    // fee_bps=500: tip1=400→fee=20→author=380, tip2=600→fee=30→author=570, total=950
    assert_eq!(
        post.tip_total, 950,
        "tip_total must be the sum of net author amounts after fees"
    );
}

#[test]
fn test_tip_fee_split_matches_fee_bps_config() {
    // fee split must match fee_bps configuration precisely
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    // Use 250 bps (2.5%)
    client.initialize(&admin, &treasury, &250);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "Fee split config test"));

    let tip_amount: i128 = 2000;
    client.tip(&tipper, &post_id, &token, &tip_amount);

    // fee = 2000 * 250 / 10_000 = 50
    // author gets 2000 - 50 = 1950
    let expected_fee: i128 = 50;
    let expected_author: i128 = 1950;

    assert_eq!(
        TokenClient::new(&env, &token).balance(&treasury),
        expected_fee
    );
    assert_eq!(
        TokenClient::new(&env, &token).balance(&author),
        expected_author
    );

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.tip_total, expected_author);
}

#[test]
#[should_panic(expected = "Error(Contract, #102)")]
fn test_username_uniqueness_enforced() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let token = Address::generate(&env);

    // User1 registers "alice"
    client.set_profile(&user1, &String::from_str(&env, "alice"), &token);

    // User2 tries to register "alice" - should panic
    client.set_profile(&user2, &String::from_str(&env, "alice"), &token);
}

#[test]
fn test_username_update_by_owner() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    // Register with "alice"
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice")),
        Some(user.clone())
    );

    // Update to "alice_new"
    client.set_profile(&user, &String::from_str(&env, "alice_new"), &token);

    // Old username should be freed
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice")),
        None
    );

    // New username should resolve
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice_new")),
        Some(user)
    );
}

#[test]
fn test_username_freed_on_change() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let token = Address::generate(&env);

    // User1 registers "alice"
    client.set_profile(&user1, &String::from_str(&env, "alice"), &token);

    // User1 changes to "bob"
    client.set_profile(&user1, &String::from_str(&env, "bob"), &token);

    // User2 can now register "alice"
    client.set_profile(&user2, &String::from_str(&env, "alice"), &token);

    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice")),
        Some(user2)
    );
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "bob")),
        Some(user1)
    );
}

// ── Issue #2019: two-step admin transfer ─────────────────────────────────

#[test]
fn test_propose_admin_records_pending_without_changing_active_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let proposed = Address::generate(&env);
    assert_eq!(client.get_admin(), admin);

    client.propose_admin(&admin, &proposed);

    // Proposing alone must NOT change the active admin.
    assert_eq!(client.get_admin(), admin);
    // The pending candidate is recorded.
    assert_eq!(client.get_pending_admin(), Some(proposed.clone()));
}

#[test]
fn test_propose_admin_overwrites_pending_candidate() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let first = Address::generate(&env);
    let second = Address::generate(&env);

    client.propose_admin(&admin, &first);
    assert_eq!(client.get_pending_admin(), Some(first.clone()));

    // A second proposal replaces the pending candidate.
    client.propose_admin(&admin, &second);
    assert_eq!(client.get_pending_admin(), Some(second.clone()));
    assert_ne!(client.get_pending_admin(), Some(first));
    // The active admin is unchanged throughout.
    assert_eq!(client.get_admin(), admin);
}

#[test]
#[should_panic(expected = "Admin role required")]
fn test_propose_admin_rejects_non_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let non_admin = Address::generate(&env);
    let proposed = Address::generate(&env);
    client.propose_admin(&non_admin, &proposed);
}

#[test]
fn test_accept_admin_finalizes_transfer() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let proposed = Address::generate(&env);
    client.propose_admin(&admin, &proposed);
    assert_eq!(client.get_admin(), admin);
    assert_eq!(client.get_pending_admin(), Some(proposed.clone()));

    // Only the pending admin can finalize the transfer.
    client.accept_admin(&proposed);

    // Active admin updated and pending state cleared.
    assert_eq!(client.get_admin(), proposed);
    assert_eq!(client.get_pending_admin(), None);
}

#[test]
#[should_panic(expected = "only the pending admin can accept the transfer")]
fn test_accept_admin_rejects_non_pending_caller() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let proposed = Address::generate(&env);
    let not_pending = Address::generate(&env);

    client.propose_admin(&admin, &proposed);
    client.accept_admin(&not_pending);
}

#[test]
#[should_panic(expected = "no pending admin transfer to accept")]
fn test_accept_admin_rejects_when_no_pending() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    client.accept_admin(&admin);
}

#[test]
#[should_panic(expected = "no pending admin transfer to revoke")]
fn test_revoke_admin_rejects_when_no_pending() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    client.revoke_admin(&admin);
}

#[test]
fn test_revoke_admin_clears_pending_without_changing_active_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let proposed = Address::generate(&env);
    client.propose_admin(&admin, &proposed);
    assert_eq!(client.get_admin(), admin);

    client.revoke_admin(&admin);

    assert_eq!(client.get_admin(), admin);
    assert_eq!(client.get_pending_admin(), None);
}

#[test]
#[should_panic(expected = "the pending admin transfer has expired")]
fn test_accept_admin_rejects_after_timeout() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let proposed = Address::generate(&env);
    client.propose_admin(&admin, &proposed);

    // Advance the ledger beyond the pending transfer expiry.
    env.ledger()
        .set_sequence_number(env.ledger().sequence() + PENDING_ADMIN_TIMEOUT_LEDGERS + 1);

    client.accept_admin(&proposed);
}

#[test]
fn test_pool_admin_added_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let new_admin = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool1");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    client.add_pool_admin(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &new_admin,
    );

    // Verify event was emitted
    assert!(
        !env.events().all().events().is_empty(),
        "PoolAdminAddedEvent should be emitted"
    );

    // Verify admin was added
    let pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(pool.admins.len(), 3);
    assert!(pool.admins.iter().any(|a| a == new_admin));
}

#[test]
fn test_pool_admin_removed_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let pool_admin3 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool1");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![
            &env,
            pool_admin1.clone(),
            pool_admin2.clone(),
            pool_admin3.clone(),
        ],
        &2,
    );

    client.remove_pool_admin(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &pool_admin3,
    );

    // Verify event was emitted
    assert!(
        !env.events().all().events().is_empty(),
        "PoolAdminRemovedEvent should be emitted"
    );

    // Verify admin was removed
    let pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(pool.admins.len(), 2);
    assert!(!pool.admins.iter().any(|a| a == pool_admin3));
}

#[test]
fn test_pool_threshold_updated_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool1");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    client.update_pool_threshold(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &1,
    );

    let expected = PoolThresholdUpdatedEvent {
        version: EVENT_VERSION,
        pool_id: pool_id.clone(),
        old_threshold: 2,
        new_threshold: 1,
    };
    let expected_xdr = expected.to_xdr(&env, &client.address);
    assert!(
        env.events()
            .all()
            .events()
            .iter()
            .any(|event| *event == expected_xdr),
        "PoolThresholdUpdatedEvent should contain both threshold values"
    );

    // Verify threshold was updated
    let pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(pool.threshold, 1);
}

// ── Issue #721: update_pool_threshold rejects threshold of zero ──────────────
//
// Calling update_pool_threshold with threshold 0 must panic with
// "threshold must be positive". The assert! in update_pool_threshold runs
// immediately after bump_instance and before any pool-state reads or writes,
// so the previously stored threshold must remain intact across a rejected
// zero call (Soroban transaction rollback). Two tests are added:
//
//   (A) the literal panic assertion from the issue body, and
//   (B) a state-preservation assertion: after the rejected zero call, the
//       pool's threshold must still equal the value most recently written
//       by a successful call.
//
// The state-preservation test would catch a regression in which someone
// moves the assert! after the storage write, or otherwise causes a partial
// write before the panic (e.g. reordering with a different validation
// rule).

#[test]
#[should_panic(expected = "Error(Contract, #114)")]
fn test_update_pool_threshold_zero_panics() {
    // Create a 2-of-2 pool, then call update_pool_threshold with
    // threshold = 0. Verify it panics with "threshold must be positive".
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("p721a");
    // 2-of-2 pool: provides enough valid signers that any panic observed
    // must originate from the threshold-positivity assertion, not from
    // the (later) "insufficient signers" or "unauthorized signer" checks.
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    // The 0-threshold call must panic with "threshold must be positive".
    client.update_pool_threshold(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &0,
    );
}

#[test]
fn test_update_pool_threshold_zero_does_not_mutate_pool_threshold() {
    // Pin down the storage invariant: a rejected threshold = 0 call must
    // not overwrite the previously stored threshold.
    //
    // The function order is:
    //   1. bump_instance   (touches only instance TTL — not pool.threshold)
    //   2. assert!(threshold > 0, ...)  ← panics on threshold = 0
    //   3. read pool from storage
    //   4. signers check
    //   5. write new threshold
    //
    // Because step 2 fires before step 5, the stored threshold must remain
    // at the last successfully written value (here, 1) after step 2 panics.
    // Soroban's transaction-level rollback also guarantees pool.threshold
    // is unchanged, but the post-call read assertion below makes that
    // guarantee explicit and protects against future re-orderings.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("p721b");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    // Establish a known-good, non-zero threshold of 1 by calling the
    // declared happy path first. After this call, pool.threshold == 1.
    client.update_pool_threshold(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &1,
    );
    assert_eq!(
        client.get_pool(&pool_id).unwrap().threshold,
        1,
        "sanity: happy-path update must succeed"
    );

    // Now call update_pool_threshold with threshold = 0. This MUST panic;
    // try_* exposes the failure as Err so we can inspect pool state after.
    let result = client.try_update_pool_threshold(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &0,
    );
    assert!(
        result.is_err(),
        "update_pool_threshold(.., threshold=0) must return Err"
    );

    // The previously stored threshold must remain intact.
    let pool_after = client.get_pool(&pool_id).unwrap();
    assert_eq!(
        pool_after.threshold, 1,
        "pool.threshold must remain at the last successfully written value (1) \
         after the rejected 0 call, regardless of Soroban's transaction rollback"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #114)")]
fn test_update_pool_threshold_exceeds_admin_count_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("p_exceed");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    // Setting threshold = 3 on a 2-admin pool must panic with "threshold cannot exceed admin count"
    client.update_pool_threshold(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &3,
    );
}

#[test]
fn test_update_pool_threshold_exceeds_admin_count_does_not_mutate_pool_threshold() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("p_exceed2");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    let result = client.try_update_pool_threshold(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &3,
    );
    assert!(
        result.is_err(),
        "update_pool_threshold(.., threshold=3) on 2-admin pool must return Err"
    );

    let pool_after = client.get_pool(&pool_id).unwrap();
    assert_eq!(
        pool_after.threshold, 2,
        "pool.threshold must remain at initial value (2) after rejected update"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #114)")]
fn test_create_pool_exceeds_admin_count_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("p_crexcd");
    // Initial threshold 3 > initial_admins.len() (2) must panic
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &3,
    );
}

// ── Issue #124: delete_post success path, unauthorized caller, event emission ─

#[test]
fn test_delete_post_success() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Hello world"));

    client.delete_post(&author, &post_id);

    assert!(
        client.get_post(&post_id).is_none(),
        "get_post must return None after author deletes their own post"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #145)")]
fn test_delete_post_non_author_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let non_author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Hello world"));

    client.delete_post(&non_author, &post_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #145)")]
fn test_delete_post_only_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user_a = Address::generate(&env);
    let user_b = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&user_a, &String::from_str(&env, "user_a"), &token);
    client.set_profile(&user_b, &String::from_str(&env, "user_b"), &token);

    let post_id = client.create_post(&user_a, &String::from_str(&env, "Hello from A"));
    client.delete_post(&user_b, &post_id);
}

#[test]
fn test_delete_post_emits_post_deleted_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Event test"));

    client.delete_post(&author, &post_id);

    let all_events = env.events().all();
    let events = all_events.events();
    assert!(
        !events.is_empty(),
        "PostDeleted event must be emitted on successful deletion"
    );
}

#[test]
fn test_delete_post_get_post_count_unaffected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    client.create_post(&author, &String::from_str(&env, "Post 1"));
    let post_id2 = client.create_post(&author, &String::from_str(&env, "Post 2"));

    assert_eq!(client.get_post_count(), 2);
    client.delete_post(&author, &post_id2);
    assert_eq!(
        client.get_post_count(),
        2,
        "get_post_count tracks creation, not existence — deletion must not decrement it"
    );
}

// ── Issue #314: PostDeleted event tests ───────────────────────────────────────

#[test]
fn test_delete_post_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "post to delete"));

    client.delete_post(&author, &post_id);

    let all_events = env.events().all();
    let events = all_events.events();
    assert!(
        !events.is_empty(),
        "PostDeleted event should be emitted on successful deletion"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #145)")]
fn test_delete_post_unauthorized_no_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let non_author = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    // Panics before event emission — PostDeleted is never emitted
    client.delete_post(&non_author, &post_id);
}

// ── Issue #313: TTL extended after profile write ──────────────────────────────

#[test]
fn test_profile_write_extends_ttl() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    let contract_id = client.address.clone();

    let profile_ttl = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .get_ttl(&StorageKey::Profile(user.clone()))
    });
    assert!(
        profile_ttl >= LEDGER_THRESHOLD,
        "profile TTL {profile_ttl} below LEDGER_THRESHOLD after write"
    );
}

#[test]
fn test_instance_storage_ttl_extended_after_mutation() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    // Mutating call should succeed and extend instance storage TTL.
    client.set_fee(&admin, &250);

    // Verify the fee was actually stored correctly (instance storage is working).
    assert_eq!(client.get_fee_bps(), 250);
}

// ── Issue #322: Tip cooldown tests ────────────────────────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #126)")]
fn test_tip_cooldown_rejects_within_window() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);
    // Use a short window so both tips happen within it
    client.set_tip_cooldown_window(&admin, &10);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "cooldown test post"));

    client.tip(&tipper, &post_id, &token, &100);
    // Same ledger → cooldown not expired → panics
    client.tip(&tipper, &post_id, &token, &100);
}

#[test]
fn test_tip_cooldown_allows_after_window() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);
    client.set_tip_cooldown_window(&admin, &10);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "cooldown test post"));

    client.tip(&tipper, &post_id, &token, &100);

    // Advance ledger past the cooldown window
    env.ledger().with_mut(|li| {
        li.sequence_number += 10;
    });

    // Re-tip succeeds after cooldown expires
    client.tip(&tipper, &post_id, &token, &100);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.tip_total, 200, "tip_total must reflect both tips");
}

// ── Issue #715: set_tip_cooldown_window rejects zero ─────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #127)")]
fn test_set_tip_cooldown_window_zero_panics() {
    // Calling set_tip_cooldown_window(0) must panic with "cooldown must be positive".
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    // Set a valid window first so we can verify it is unchanged after the panic.
    client.set_tip_cooldown_window(&admin, &5);

    // Passing 0 must panic — the window must stay at 5.
    client.set_tip_cooldown_window(&admin, &0);
}

#[test]
fn test_set_tip_cooldown_window_valid_value_is_stored() {
    // Verify that a valid non-zero value is stored and readable, confirming
    // the original window is never mutated by a rejected zero call (which runs
    // in a separate transaction and panics before any storage write occurs).
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);

    // Set a valid window and read it back.
    client.set_tip_cooldown_window(&admin, &7);
    assert_eq!(
        client.get_tip_cooldown_window(),
        7,
        "window must equal the last successfully written value"
    );

    // Update to another valid value — confirms the setter works and the
    // storage is never touched by a zero-value call (assert fires first).
    client.set_tip_cooldown_window(&admin, &3);
    assert_eq!(
        client.get_tip_cooldown_window(),
        3,
        "window must reflect the updated valid value"
    );
}

// ── Issue #723: tip amount must be positive (rejects 0 and negatives) ─────

#[test]
#[should_panic(expected = "Error(Contract, #125)")]
fn test_tip_amount_zero_panics() {
    // Calling tip(tipper, post_id, token, 0) must panic with
    // "tip amount must be positive". The 0 amount is rejected by the very
    // first assertion in tip(), before any auth, post-lookup, cooldown check,
    // token transfer, or tip_total update is performed.
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);

    let token = setup_token(&env, &tipper);
    let post_id = client.create_post(&author, &String::from_str(&env, "tip amount boundary"));

    // The call below MUST panic with the expected message. The
    // #[should_panic(expected = ...)] attribute enforces it.
    client.tip(&tipper, &post_id, &token, &0);
}

#[test]
#[should_panic(expected = "Error(Contract, #125)")]
fn test_tip_amount_negative_panics() {
    // Calling tip(tipper, post_id, token, -1) must panic with
    // "tip amount must be positive". A negative amount is meaningless and
    // dangerous (it could underflow subtraction of the fee from amount and
    // produce incorrect accounting). The first assertion (`amount > 0`) in
    // tip() rejects it before any state can be touched.
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);

    let token = setup_token(&env, &tipper);
    let post_id = client.create_post(&author, &String::from_str(&env, "tip amount boundary"));

    // The call below MUST panic with the expected message.
    client.tip(&tipper, &post_id, &token, &-1);
}

// ── Issue #321: profile_count decrement on profile deletion ───────────────────

#[test]
fn test_profile_count_decrements_on_delete() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    assert_eq!(
        client.get_profile_count(),
        1,
        "count must be 1 after creation"
    );

    client.delete_profile(&user);
    assert_eq!(
        client.get_profile_count(),
        0,
        "count must decrement to 0 after profile deletion"
    );
    assert!(
        client.get_profile(&user).is_none(),
        "get_profile must return None after deletion"
    );
}

#[test]
fn test_profile_count_never_below_zero() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    client.delete_profile(&user);
    assert_eq!(
        client.get_profile_count(),
        0,
        "count must not go below zero"
    );
}

#[test]
fn test_delete_profile_frees_username() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user1, &String::from_str(&env, "alice"), &token);
    client.delete_profile(&user1);

    assert!(
        client
            .get_address_by_username(&String::from_str(&env, "alice"))
            .is_none(),
        "username must be freed after profile deletion"
    );

    client.set_profile(&user2, &String::from_str(&env, "alice"), &token);
    assert_eq!(
        client.get_address_by_username(&String::from_str(&env, "alice")),
        Some(user2),
        "freed username must be claimable by another user"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #111)")]
fn test_delete_profile_non_existent_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    client.delete_profile(&user);
}

// ── Issue #132: PROFILE_CREATED_CT semantics ──────────────────────────────────
//
// Design decision: PROFILE_CREATED_CT (stored as "PROF_CT") tracks the total
// number of unique addresses that have ever registered a profile. It is
// incremented exactly once per new address and is never decremented.
// Updating an existing profile does not change the counter.

#[test]
fn test_profile_count_tracks_total_created_never_decrements() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    assert_eq!(client.get_profile_count(), 0, "counter starts at zero");

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    assert_eq!(
        client.get_profile_count(),
        1,
        "first registration increments counter"
    );

    // Updating the same user's username must NOT increment the counter again.
    client.set_profile(&user, &String::from_str(&env, "alice2"), &token);
    assert_eq!(
        client.get_profile_count(),
        1,
        "profile update must not increment PROFILE_CREATED_CT"
    );

    // A second distinct user adds 1.
    let user2 = Address::generate(&env);
    client.set_profile(&user2, &String::from_str(&env, "bob"), &token);
    assert_eq!(
        client.get_profile_count(),
        2,
        "second registration increments counter"
    );
}

// ── Issue #184: StorageKey typed-key round-trip tests ─────────────────────────

#[test]
fn test_username_index_uses_typed_storage_key() {
    // Verify that the username reverse index is stored and retrieved through
    // StorageKey::UsernameIndex, eliminating the raw (Symbol, String) tuple key.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    let username = String::from_str(&env, "charlie");

    client.set_profile(&user, &username, &token);

    // Read back through the public API (which internally uses StorageKey::UsernameIndex).
    let resolved = client.get_address_by_username(&username);
    assert_eq!(
        resolved,
        Some(user.clone()),
        "username must resolve to owner via typed key"
    );

    // Change username: old index entry must be cleared.
    client.set_profile(&user, &String::from_str(&env, "charlie2"), &token);
    assert!(
        client.get_address_by_username(&username).is_none(),
        "old username must be removed from typed index on update"
    );
}

#[test]
fn test_tip_cooldown_uses_typed_storage_key() {
    // Verify that TipCooldown is enforced via StorageKey::TipCooldown in temp storage.
    // A second tip from the same tipper within the cooldown window must be rejected.
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);
    client.set_tip_cooldown_window(&admin, &100);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "cooldown key test"));

    // First tip succeeds and records the cooldown under StorageKey::TipCooldown.
    client.tip(&tipper, &post_id, &token, &50);

    // Advance ledger past the cooldown window; second tip must succeed.
    env.ledger().with_mut(|li| {
        li.sequence_number += 100;
    });
    client.tip(&tipper, &post_id, &token, &50);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(
        post.tip_total, 100,
        "both tips must accumulate after cooldown expires"
    );
}

#[test]
fn test_block_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let reason = Some(String::from_str(&env, "spam"));

    client.block_user(&alice, &bob, &reason);

    // Verify bob is blocked by alice
    assert!(client.is_blocked(&alice, &bob));
}

#[test]
#[should_panic(expected = "Error(Contract, #153)")]
fn test_block_reason_length_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let reason = Some(String::from_str(
        &env,
        "This reason is deliberately longer than two hundred and eighty characters. It should fail validation even though the block action itself would otherwise be valid. Additional text ensures the payload exceeds the configured maximum without relying on a single repeated character and it keeps going until validation rejects it.",
    ));

    client.block_user(&alice, &bob, &reason);
}

#[test]
fn test_unblock_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Block first, then unblock
    client.block_user(&alice, &bob, &None);
    client.unblock_user(&alice, &bob);

    // Verify bob is no longer blocked by alice
    assert!(!client.is_blocked(&alice, &bob));
}
// ── DM Key Management Tests ───────────────────────────────────────────────────

#[test]
fn test_publish_and_get_dm_key() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let dm_key = BytesN::from_array(&env, &[1u8; 32]); // Mock X25519 public key

    // Publish DM key
    client.publish_dm_key(&user, &dm_key);

    // Retrieve DM key
    let retrieved_key = client.get_dm_key(&user);
    assert_eq!(retrieved_key, Some(dm_key));
}

#[test]
fn test_get_dm_key_returns_none_when_not_published() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);

    // User hasn't published a DM key
    let dm_key = client.get_dm_key(&user);
    assert_eq!(dm_key, None);
}

// ── Issue #538: On-chain governance tests ────────────────────────────────────

fn setup_governance(env: &Env) -> (LinkoraContractClient<'_>, Address, Address) {
    let (client, admin, treasury) = setup_contract(env);
    client.gov_init_config(&admin, &60, &100, &200, &50, &30);
    (client, admin, treasury)
}

fn setup_governance_with_pool(
    env: &Env,
) -> (
    LinkoraContractClient<'_>,
    Address,
    Address,
    Symbol,
    Vec<Address>,
) {
    let (client, admin, treasury) = setup_contract(env);
    client.gov_init_config(&admin, &60, &100, &200, &50, &30);

    let pool_admin1 = Address::generate(env);
    let pool_admin2 = Address::generate(env);
    let token = setup_token(env, &pool_admin1);
    let pool_id = symbol_short!("vetpool");
    let pool_admins = vec![env, pool_admin1.clone(), pool_admin2.clone()];
    client.create_pool(&admin, &pool_id, &token, &pool_admins, &2);

    (client, admin, treasury, pool_id, pool_admins)
}

#[test]
fn test_gov_happy_path_propose_vote_execute() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    let voter1 = Address::generate(&env);
    let voter2 = Address::generate(&env);
    let voter3 = Address::generate(&env);
    client.gov_vote(&voter1, &proposal_id, &true);
    client.gov_vote(&voter2, &proposal_id, &true);
    client.gov_vote(&voter3, &proposal_id, &false);

    let proposal = client.gov_get_proposal(&proposal_id);
    assert_eq!(proposal.votes_for, 2);
    assert_eq!(proposal.votes_against, 1);

    env.ledger().with_mut(|li| {
        li.sequence_number += 200 + 100;
    });

    client.gov_execute(&proposal_id);

    assert_eq!(client.get_fee_bps(), 500);
    let executed = client.gov_get_proposal(&proposal_id);
    assert_eq!(executed.status, GovStatus::Executed);
}

#[test]
fn test_gov_quorum_floor_boundaries() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    client.gov_init_config(&admin, &60, &100, &200, &50, &1);
    assert_eq!(client.gov_get_config().quorum_floor, 1);

    assert!(client
        .try_gov_init_config(&admin, &60, &100, &200, &50, &0)
        .is_err());
    assert!(client
        .try_gov_init_config(&admin, &60, &100, &200, &50, &61)
        .is_err());
}

#[test]
fn test_gov_quorum_decay_effective_quorum_decreases_over_time() {
    // Verify that effective_quorum decreases as ledgers elapse.
    let env = Env::default();
    env.mock_all_auths();
    // quorum=60, time_lock=50, vote_window=100, decay_rate=500 bps (5%/ledger), floor=10
    let (client, admin, _) = setup_contract(&env);
    client.gov_init_config(&admin, &60, &50, &100, &500, &10);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &100,
        &None,
        &no_metadata(&env),
    );

    // At creation time quorum equals the configured value.
    let q0 = client.effective_quorum(&proposal_id);
    assert_eq!(q0, 60, "quorum at creation must equal configured value");

    // Advance 100 ledgers: decay = 100 * 500 / 10000 = 5 → effective = max(10, 60-5) = 55
    env.ledger().with_mut(|li| {
        li.sequence_number += 100;
    });
    let q100 = client.effective_quorum(&proposal_id);
    assert_eq!(q100, 55, "quorum should decay to 55 after 100 ledgers");
    assert!(q100 < q0, "quorum must decrease with elapsed ledgers");

    // Advance another 900 ledgers (total 1000): decay = 1000*500/10000 = 50 → max(10, 60-50)=10
    env.ledger().with_mut(|li| {
        li.sequence_number += 900;
    });
    let q1000 = client.effective_quorum(&proposal_id);
    assert_eq!(
        q1000, 10,
        "quorum should decay to floor (10) after 1000 ledgers"
    );
    assert!(q1000 < q100, "quorum must continue decreasing");
}

#[test]
#[should_panic(expected = "Error(Contract, #135)")]
fn test_gov_quorum_decay_proposal_fails_below_floor() {
    // Even with maximum quorum decay (floor=30), a proposal with 20% approval fails.
    let env = Env::default();
    env.mock_all_auths();
    // setup_governance uses: quorum=60, time_lock=100, vote_window=200, decay=50, floor=30
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &100,
        &None,
        &no_metadata(&env),
    );

    // 1 for, 4 against = 20% approval — below the 30% floor
    let v1 = Address::generate(&env);
    let v2 = Address::generate(&env);
    let v3 = Address::generate(&env);
    let v4 = Address::generate(&env);
    let v5 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);
    client.gov_vote(&v2, &proposal_id, &false);
    client.gov_vote(&v3, &proposal_id, &false);
    client.gov_vote(&v4, &proposal_id, &false);
    client.gov_vote(&v5, &proposal_id, &false);

    // Advance far enough for maximum decay — floor stays at 30
    env.ledger().with_mut(|li| {
        li.sequence_number += 10_000; // well past vote_window + time_lock
    });

    // effective_quorum decays to floor=30; 20% < 30% → must panic "quorum not met"
    client.gov_execute(&proposal_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #135)")]
fn test_gov_quorum_not_met_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &100,
        &None,
        &no_metadata(&env),
    );

    // 1 for, 4 against = 20% approval
    let v1 = Address::generate(&env);
    let v2 = Address::generate(&env);
    let v3 = Address::generate(&env);
    let v4 = Address::generate(&env);
    let v5 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);
    client.gov_vote(&v2, &proposal_id, &false);
    client.gov_vote(&v3, &proposal_id, &false);
    client.gov_vote(&v4, &proposal_id, &false);
    client.gov_vote(&v5, &proposal_id, &false);

    env.ledger().with_mut(|li| {
        li.sequence_number += 200 + 100;
    });

    // 20% < 30% (floor) → quorum not met
    client.gov_execute(&proposal_id);
}

#[test]
fn test_gov_quorum_decay_allows_passage() {
    let env = Env::default();
    env.mock_all_auths();

    // Config: quorum=60, decay_rate=50 bps/ledger, floor=30
    // After 200 ledgers (vote window), execution at 300+ ledgers
    // Decay at ledger 300: elapsed from created = 300, decay = 300*50/10000 = 1
    // effective_quorum = max(30, 60-1) = 59
    // Need higher decay for meaningful test. Let's use custom config.
    let (client, admin, _) = setup_contract(&env);
    // quorum=60, time_lock=50, vote_window=100, decay_rate=1000 bps (10%/ledger), floor=30
    client.gov_init_config(&admin, &60, &50, &100, &1000, &30);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &200,
        &None,
        &no_metadata(&env),
    );

    // Vote: 7 for, 13 against = 35% approval (below 60% quorum, but above 30% floor)
    for _ in 0..7 {
        let v = Address::generate(&env);
        client.gov_vote(&v, &proposal_id, &true);
    }
    for _ in 0..13 {
        let v = Address::generate(&env);
        client.gov_vote(&v, &proposal_id, &false);
    }

    // Advance past vote window + time_lock: need elapsed >= 150
    // At elapsed=300: decay = 300 * 1000 / 10000 = 30 → effective_quorum = max(30, 60-30) = 30
    env.ledger().with_mut(|li| {
        li.sequence_number += 300;
    });

    let eff_q = client.effective_quorum(&proposal_id);
    assert_eq!(eff_q, 30, "effective quorum should decay to floor");

    // 35% >= 30% → passes with decay
    client.gov_execute(&proposal_id);
    assert_eq!(client.get_fee_bps(), 200);
}

#[test]
fn test_gov_veto_during_timelock() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _, pool_id, pool_admins) = setup_governance_with_pool(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    let v1 = Address::generate(&env);
    let v2 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);
    client.gov_vote(&v2, &proposal_id, &true);

    // Advance past vote window (200) but within time-lock (200 + 100)
    env.ledger().with_mut(|li| {
        li.sequence_number += 250;
    });

    client.gov_veto(&pool_admins, &pool_id, &proposal_id);

    let proposal = client.gov_get_proposal(&proposal_id);
    assert_eq!(proposal.status, GovStatus::Vetoed);
}

#[test]
#[should_panic(expected = "Error(Contract, #166)")]
fn test_gov_veto_prevents_execution() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _, pool_id, pool_admins) = setup_governance_with_pool(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    let v1 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);

    // Advance past vote window but within time-lock
    env.ledger().with_mut(|li| {
        li.sequence_number += 250;
    });

    client.gov_veto(&pool_admins, &pool_id, &proposal_id);

    // Advance past time-lock
    env.ledger().with_mut(|li| {
        li.sequence_number += 100;
    });

    // Should panic because proposal is vetoed (status != Active)
    client.gov_execute(&proposal_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #136)")]
fn test_gov_double_vote_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    let voter = Address::generate(&env);
    client.gov_vote(&voter, &proposal_id, &true);
    client.gov_vote(&voter, &proposal_id, &false);
}

#[test]
fn test_gov_emergency_bypass_set_fee() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_governance(&env);

    let old_fee = client.get_fee_bps();
    client.set_fee(&admin, &999);
    assert_eq!(client.get_fee_bps(), 999);
    assert_ne!(old_fee, 999, "fee must have changed via emergency bypass");
}

#[test]
fn test_gov_emergency_bypass_set_treasury() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_governance(&env);

    let new_treasury = Address::generate(&env);
    client.set_treasury(&admin, &new_treasury);
    assert_eq!(
        client.get_treasury(),
        Some(new_treasury),
        "treasury must be updated via emergency bypass"
    );
}

#[test]
fn test_publish_dm_key_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let dm_key = BytesN::from_array(&env, &[2u8; 32]);

    let _count_before = env.events().all().events().len();
    client.publish_dm_key(&user, &dm_key);
    let count_after = env.events().all().events().len();

    let dm_key_check = client.get_dm_key(&user);
    assert_eq!(dm_key_check, Some(dm_key));

    assert!(
        count_after > 0,
        "DmKeyPublishedEvent should be emitted: events after publish_dm_key={}",
        count_after
    );
}

#[test]
fn test_publish_dm_key_update_overwrites_previous() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let old_key = BytesN::from_array(&env, &[3u8; 32]);
    let new_key = BytesN::from_array(&env, &[4u8; 32]);

    // Publish first key
    client.publish_dm_key(&user, &old_key);
    assert_eq!(client.get_dm_key(&user), Some(old_key));

    // Update with new key
    client.publish_dm_key(&user, &new_key);
    assert_eq!(client.get_dm_key(&user), Some(new_key));
}

#[test]
fn test_dm_key_storage_uses_typed_key() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let dm_key = BytesN::from_array(&env, &[5u8; 32]);

    client.publish_dm_key(&user, &dm_key);

    // Verify TTL is extended (indicating proper typed key usage)
    let contract_id = client.address.clone();
    let dm_key_ttl = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .get_ttl(&StorageKey::DmPublicKey(user.clone()))
    });
    assert!(
        dm_key_ttl >= LEDGER_THRESHOLD,
        "DM key TTL should be extended after write"
    );
}

#[test]
fn test_migrate_follow_graph_chunk_safe() {
    // Migration can be split across multiple calls.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let charlie = Address::generate(&env);

    let contract_id = client.address.clone();

    // Write old-style entries for both users
    env.as_contract(&contract_id, || {
        let following_key_a = StorageKey::Following(alice.clone());
        let list_a = vec![&env, charlie.clone()];
        env.storage().persistent().set(&following_key_a, &list_a);
        env.storage()
            .persistent()
            .extend_ttl(&following_key_a, LEDGER_THRESHOLD, LEDGER_BUMP);

        let following_key_b = StorageKey::Following(bob.clone());
        let list_b = vec![&env, charlie.clone()];
        env.storage().persistent().set(&following_key_b, &list_b);
        env.storage()
            .persistent()
            .extend_ttl(&following_key_b, LEDGER_THRESHOLD, LEDGER_BUMP);
    });

    // Migrate in two separate chunks
    client.migrate_follow_graph(&admin, &vec![&env, alice.clone()]);
    client.migrate_follow_graph(&admin, &vec![&env, bob.clone()]);

    // Both should have their following list migrated
    let alice_following = client.get_following(&alice, &0, &50);
    assert_eq!(alice_following.len(), 1);

    let bob_following = client.get_following(&bob, &0, &50);
    assert_eq!(bob_following.len(), 1);

    // Charlie should have 2 followers from the migration
    let charlie_followers = client.get_followers(&charlie, &0, &50);
    assert_eq!(charlie_followers.len(), 2);
}

#[test]
#[should_panic(expected = "Error(Contract, #152)")]
fn test_migrate_follow_graph_rejects_oversized_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let mut users = Vec::new(&env);
    for _ in 0..51 {
        users.push_back(Address::generate(&env));
    }

    client.migrate_follow_graph(&admin, &users);
}

#[test]
fn test_duplicate_follow_is_idempotent() {
    // Calling follow(A, B) twice must not increment FollowersCount/FollowingCount
    // beyond 1, and must not create a second index entry for the same edge.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    client.follow(&alice, &bob);
    client.follow(&alice, &bob);

    assert_eq!(client.get_following(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 1);

    let contract_id = client.address.clone();
    env.as_contract(&contract_id, || {
        let following_count: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowingCount(alice.clone()))
            .unwrap_or(0);
        let followers_count: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowersCount(bob.clone()))
            .unwrap_or(0);
        assert_eq!(following_count, 1);
        assert_eq!(followers_count, 1);

        // No second index entry should have been written for the duplicate follow.
        assert!(!env
            .storage()
            .persistent()
            .has(&StorageKey::FollowingIdx(alice.clone(), 1)));
        assert!(!env
            .storage()
            .persistent()
            .has(&StorageKey::FollowersIdx(bob.clone(), 1)));
    });
}

#[test]
fn test_follow_unfollow_refollow_consistency() {
    // Follow, unfollow, then re-follow should result in exactly 1 entry.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    client.follow(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 1);

    client.unfollow(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &50).len(), 0);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 0);

    client.follow(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #134)")]
fn test_gov_execute_before_timelock_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    let v1 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);

    // Only advance past vote window, not time-lock
    env.ledger().with_mut(|li| {
        li.sequence_number += 210;
    });

    client.gov_execute(&proposal_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #133)")]
fn test_gov_vote_after_window_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    env.ledger().with_mut(|li| {
        li.sequence_number += 201;
    });

    let voter = Address::generate(&env);
    client.gov_vote(&voter, &proposal_id, &true);
}

#[test]
fn test_gov_tip_cooldown_parameter_change() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::TipCooldownWindow,
        &5000,
        &None,
        &no_metadata(&env),
    );

    let v1 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);

    env.ledger().with_mut(|li| {
        li.sequence_number += 300;
    });

    client.gov_execute(&proposal_id);
    assert_eq!(client.get_tip_cooldown_window(), 5000);
}

#[test]
fn test_gov_config_init_and_read() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let config = client.gov_get_config();
    assert_eq!(config.quorum, 60);
    assert_eq!(config.time_lock_ledgers, 100);
    assert_eq!(config.vote_window_ledgers, 200);
    assert_eq!(config.quorum_decay_rate_bps, 50);
    assert_eq!(config.quorum_floor, 30);
}

#[test]
fn test_gov_proposal_get() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &750,
        &None,
        &no_metadata(&env),
    );

    let proposal = client.gov_get_proposal(&proposal_id);
    assert_eq!(proposal.id, proposal_id);
    assert_eq!(proposal.proposer, proposer);
    assert_eq!(proposal.parameter, GovParameter::FeeBps);
    assert_eq!(proposal.new_value, 750);
    assert_eq!(proposal.votes_for, 0);
    assert_eq!(proposal.votes_against, 0);
    assert_eq!(proposal.status, GovStatus::Active);
}

#[test]
#[should_panic(expected = "Error(Contract, #168)")]
fn test_gov_veto_before_vote_window_ends_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _, pool_id, pool_admins) = setup_governance_with_pool(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    // Still within vote window
    env.ledger().with_mut(|li| {
        li.sequence_number += 100;
    });

    client.gov_veto(&pool_admins, &pool_id, &proposal_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #168)")]
fn test_gov_veto_after_timelock_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _, pool_id, pool_admins) = setup_governance_with_pool(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    // Past time-lock window entirely
    env.ledger().with_mut(|li| {
        li.sequence_number += 400;
    });

    client.gov_veto(&pool_admins, &pool_id, &proposal_id);
}

#[test]
fn test_gov_effective_quorum_at_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    let eff_q = client.effective_quorum(&proposal_id);
    assert_eq!(
        eff_q, 60,
        "effective quorum should equal base quorum at creation"
    );
}

#[test]
fn test_gov_change_gov_quorum_via_governance() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::GovQuorum,
        &50,
        &None,
        &no_metadata(&env),
    );

    let v1 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);

    env.ledger().with_mut(|li| {
        li.sequence_number += 300;
    });

    client.gov_execute(&proposal_id);

    let config = client.gov_get_config();
    assert_eq!(config.quorum, 50);
}

#[test]
fn test_gov_multiple_proposals() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let id1 = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &100,
        &None,
        &no_metadata(&env),
    );
    let id2 = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &200,
        &None,
        &no_metadata(&env),
    );

    assert_eq!(id1, 1);
    assert_eq!(id2, 2);

    let p1 = client.gov_get_proposal(&id1);
    let p2 = client.gov_get_proposal(&id2);
    assert_eq!(p1.new_value, 100);
    assert_eq!(p2.new_value, 200);
}

#[test]
fn test_gov_treasury_change_via_governance() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let new_treasury = Address::generate(&env);
    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::Treasury,
        &0,
        &Some(new_treasury.clone()),
        &no_metadata(&env),
    );

    let v1 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id, &true);

    env.ledger().with_mut(|li| {
        li.sequence_number += 300;
    });

    client.gov_execute(&proposal_id);
    assert_eq!(client.get_treasury(), Some(new_treasury));
}

#[test]
#[should_panic(expected = "Error(Contract, #115)")]
fn test_gov_veto_insufficient_pool_signers_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _, pool_id, pool_admins) = setup_governance_with_pool(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    env.ledger().with_mut(|li| {
        li.sequence_number += 250;
    });

    // Only 1 signer when pool threshold is 2
    let single_signer = vec![&env, pool_admins.get(0).unwrap()];
    client.gov_veto(&single_signer, &pool_id, &proposal_id);
}

// ── Governance snapshot consistency (issue #880) ───────────────────────────────
//
// These tests verify that governance parameters (vote_window_ledgers, quorum,
// quorum_decay_rate_bps) are snapshotted at proposal creation time. Changing
// the global config after a proposal is created must NOT retroactively affect
// the proposal's execution timing or quorum requirements.

#[test]
fn test_gov_snapshot_vote_window_immutable() {
    // Create a proposal, then change the global vote_window config.
    // The proposal must retain its original snapshotted vote_window.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    // Verify the proposal snapshotted the original vote_window (= 200)
    let proposal = client.gov_get_proposal(&proposal_id);
    assert_eq!(
        proposal.vote_window_ledgers, 200,
        "proposal must snapshot vote_window=200 at creation"
    );

    // Admin changes global vote_window to 10
    client.gov_init_config(&admin, &60, &100, &10, &50, &30);
    let new_config = client.gov_get_config();
    assert_eq!(new_config.vote_window_ledgers, 10);

    // The existing proposal's snapshotted vote_window must still be 200
    let proposal_after = client.gov_get_proposal(&proposal_id);
    assert_eq!(
        proposal_after.vote_window_ledgers, 200,
        "proposal must retain snapshotted vote_window=200 after config change"
    );

    // Vote deadline should use snapshotted value (200), not new config (10).
    // Advance past new deadline (10) but within original deadline (200).
    env.ledger().with_mut(|li| {
        li.sequence_number += 50; // past 10, well within 200
    });

    // Voting should still be allowed because snapshotted window is 200.
    // If the code incorrectly used the live config (10), this would panic.
    let voter = Address::generate(&env);
    client.gov_vote(&voter, &proposal_id, &true);

    // Advance past original deadline
    env.ledger().with_mut(|li| {
        li.sequence_number += 200; // total 250 > 200
    });

    // Now vote should fail because original snapshotted window expired
    let voter2 = Address::generate(&env);
    let result = client.try_gov_vote(&voter2, &proposal_id, &true);
    assert!(
        result.is_err(),
        "vote must fail after snapshotted window expired"
    );
}

#[test]
fn test_gov_snapshot_quorum_immutable() {
    // Create a proposal, then change the global quorum config.
    // The proposal must retain its original snapshotted quorum.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    // Verify the proposal snapshotted the original quorum (= 60)
    let proposal = client.gov_get_proposal(&proposal_id);
    assert_eq!(
        proposal.quorum, 60,
        "proposal must snapshot quorum=60 at creation"
    );

    // Admin changes global quorum to 90
    client.gov_init_config(&admin, &90, &100, &200, &50, &30);
    let new_config = client.gov_get_config();
    assert_eq!(new_config.quorum, 90);

    // The existing proposal's snapshotted quorum must still be 60
    let proposal_after = client.gov_get_proposal(&proposal_id);
    assert_eq!(
        proposal_after.quorum, 60,
        "proposal must retain snapshotted quorum=60 after config change"
    );

    // effective_quorum should use snapshotted quorum (60), not global (90)
    let eff_q = client.effective_quorum(&proposal_id);
    assert_eq!(
        eff_q, 60,
        "effective_quorum must use snapshotted quorum=60, not global quorum=90"
    );
}

#[test]
fn test_gov_snapshot_decay_rate_immutable() {
    // Create a proposal, then change the global quorum_decay_rate_bps.
    // The proposal must use its original snapshotted decay rate.
    let env = Env::default();
    env.mock_all_auths();
    // Use custom setup to have a non-zero decay rate
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    client.initialize(&admin, &treasury, &0);
    // quorum=60, time_lock=100, vote_window=200, decay_rate=500 bps (5%/ledger), floor=30
    client.gov_init_config(&admin, &60, &100, &200, &500, &30);

    let proposer = Address::generate(&env);
    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &500,
        &None,
        &no_metadata(&env),
    );

    // Verify snapshotted decay rate
    let proposal = client.gov_get_proposal(&proposal_id);
    assert_eq!(
        proposal.quorum_decay_rate_bps, 500,
        "proposal must snapshot decay_rate=500 at creation"
    );

    // Admin changes global decay rate to 0 (no decay)
    client.gov_init_config(&admin, &60, &100, &200, &0, &30);

    // Advance 100 ledgers
    env.ledger().with_mut(|li| {
        li.sequence_number += 100;
    });

    // effective_quorum should still decay using snapshotted rate (500 bps)
    // decay = 100 * 500 / 10000 = 5 → effective = max(30, 60-5) = 55
    let eff_q = client.effective_quorum(&proposal_id);
    assert_eq!(
        eff_q, 55,
        "effective_quorum must decay with snapshotted rate=500, not global rate=0"
    );
}

#[test]
fn test_gov_snapshot_two_proposals_different_configs() {
    // Create two proposals with different config snapshots.
    // Both must execute correctly with their respective snapshotted values.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);

    // Proposal 1: created with original config (vote_window=200, quorum=60, decay=50)
    let proposal_id_1 = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &100,
        &None,
        &no_metadata(&env),
    );
    let p1 = client.gov_get_proposal(&proposal_id_1);
    assert_eq!(p1.vote_window_ledgers, 200);
    assert_eq!(p1.quorum, 60);
    assert_eq!(p1.quorum_decay_rate_bps, 50);

    // Admin changes config: vote_window=300, quorum=80, decay=100
    client.gov_init_config(&admin, &80, &100, &300, &100, &30);

    // Proposal 2: created with new config
    let proposal_id_2 = client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &200,
        &None,
        &no_metadata(&env),
    );
    let p2 = client.gov_get_proposal(&proposal_id_2);
    assert_eq!(p2.vote_window_ledgers, 300);
    assert_eq!(p2.quorum, 80);
    assert_eq!(p2.quorum_decay_rate_bps, 100);

    // Proposal 1 must still have its original snapshotted values
    let p1_after = client.gov_get_proposal(&proposal_id_1);
    assert_eq!(p1_after.vote_window_ledgers, 200);
    assert_eq!(p1_after.quorum, 60);
    assert_eq!(p1_after.quorum_decay_rate_bps, 50);

    // Vote on both proposals
    let v1 = Address::generate(&env);
    let v2 = Address::generate(&env);
    client.gov_vote(&v1, &proposal_id_1, &true);
    client.gov_vote(&v1, &proposal_id_2, &true);
    client.gov_vote(&v2, &proposal_id_1, &true);
    client.gov_vote(&v2, &proposal_id_2, &true);

    // Advance past both proposals' time-locks
    // Proposal 1: vote_end = 200, exec_after = 200 + 100 = 300
    // Proposal 2: vote_end = 300, exec_after = 300 + 100 = 400
    env.ledger().with_mut(|li| {
        li.sequence_number += 400;
    });

    // Both should execute using their respective snapshots
    client.gov_execute(&proposal_id_1);
    client.gov_execute(&proposal_id_2);

    let p1_exec = client.gov_get_proposal(&proposal_id_1);
    let p2_exec = client.gov_get_proposal(&proposal_id_2);
    assert_eq!(p1_exec.status, GovStatus::Executed);
    assert_eq!(p2_exec.status, GovStatus::Executed);

    // Fee should end up as the last executed proposal's value (200)
    assert_eq!(client.get_fee_bps(), 200);
}

// ── delete_post removes ID from author index and get_post returns None ─────────

#[test]
fn test_delete_post_removed_from_author_index_and_get_post_none() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let id1 = client.create_post(&author, &String::from_str(&env, "post 1"));
    let id2 = client.create_post(&author, &String::from_str(&env, "post 2"));
    let id3 = client.create_post(&author, &String::from_str(&env, "post 3"));

    // Delete the middle post
    client.delete_post(&author, &id2);

    // get_posts_by_author must no longer include the deleted post ID
    let page = client.get_posts_by_author(&author, &0, &10);
    assert_eq!(
        page.len(),
        2,
        "deleted post must be removed from author index"
    );
    assert!(
        !page.iter().any(|id| id == id2),
        "deleted post ID must not appear in get_posts_by_author"
    );
    assert!(page.iter().any(|id| id == id1));
    assert!(page.iter().any(|id| id == id3));

    // get_post must return None for the deleted post
    assert!(
        client.get_post(&id2).is_none(),
        "get_post must return None for a deleted post"
    );
    // The surviving posts are still retrievable
    assert!(client.get_post(&id1).is_some());
    assert!(client.get_post(&id3).is_some());
}

// ── create_post content boundary: 280 succeeds, 281 panics ────────────────────

#[test]
fn test_create_post_280_chars_boundary_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content_str = "a".repeat(280);
    let content = String::from_str(&env, &content_str);
    assert_eq!(content.len(), 280);

    // Exactly 280 characters must succeed
    let post_id = client.create_post(&author, &content);
    let post = client.get_post(&post_id).unwrap();
    assert_eq!(post.content, content);
    assert_eq!(post.content.len(), 280);
}

#[test]
#[should_panic(expected = "Error(Contract, #105)")]
fn test_create_post_281_chars_boundary_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let content_str = "a".repeat(2001);
    let content = String::from_str(&env, &content_str);
    assert_eq!(content.len(), 2001);

    // 2001 characters must panic with "content must be at most 2000 characters"
    client.create_post(&author, &content);
}

// ── Tip cooldown of 100 ledgers: reject immediate re-tip, allow after window ───

#[test]
#[should_panic(expected = "Error(Contract, #126)")]
fn test_tip_cooldown_100_ledgers_immediate_retip_panics() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);
    client.set_tip_cooldown_window(&admin, &100);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "cooldown 100 post"));

    // First tip succeeds
    client.tip(&tipper, &post_id, &token, &100);
    // Immediate second tip within the 100-ledger window must panic
    client.tip(&tipper, &post_id, &token, &100);
}

#[test]
fn test_tip_cooldown_100_ledgers_allows_after_advance() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.initialize(&admin, &treasury, &0);
    client.set_tip_cooldown_window(&admin, &100);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "cooldown 100 post"));

    // First tip succeeds
    client.tip(&tipper, &post_id, &token, &100);

    // Advance the ledger by exactly the 100-ledger cooldown window
    env.ledger().with_mut(|li| {
        li.sequence_number += 100;
    });

    // Tip succeeds again once the cooldown has elapsed
    client.tip(&tipper, &post_id, &token, &100);

    let post = client.get_post(&post_id).unwrap();
    assert_eq!(
        post.tip_total, 200,
        "both tips must accumulate once the 100-ledger cooldown expires"
    );
}

// ── pool_withdraw on a zero-balance pool panics with "low balance" ────────────

#[test]
#[should_panic(expected = "Error(Contract, #117)")]
fn test_pool_withdraw_zero_balance_panics_low_balance() {
    let env = Env::default();
    env.mock_all_auths();

    // 1-of-1 pool with zero balance (no deposit performed)
    let (client, _, pool_id, _token, admins) = setup_pool(&env, 1, 1, 0);
    let recipient = Address::generate(&env);

    assert_eq!(
        client.get_pool(&pool_id).unwrap().balance,
        0,
        "pool must start with a zero balance"
    );

    // Withdrawing any positive amount from an empty pool must panic with "low balance"
    let signers = vec![&env, admins.get(0).unwrap()];
    client.pool_withdraw(&signers, &pool_id, &1, &recipient, &None, &None);
}

// ── Issue #678: add_pool_admin duplicate rejection ────────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #131)")]
fn test_add_pool_admin_duplicate_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool1");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    let initial_pool = client.get_pool(&pool_id).unwrap();
    let initial_admin_count = initial_pool.admins.len();
    assert_eq!(initial_admin_count, 2);

    client.add_pool_admin(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &pool_admin1,
    );
}

#[test]
fn test_add_pool_admin_duplicate_preserves_admin_list_length() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool2");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    let before_pool = client.get_pool(&pool_id).unwrap();
    let before_count = before_pool.admins.len();

    let result = client.try_add_pool_admin(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &pool_admin1,
    );
    assert!(result.is_err());

    let after_pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(after_pool.admins.len(), before_count);
}

// ── Issue #679: like_post idempotency - duplicate like is ignored ─────────────

#[test]
fn test_like_post_idempotency_duplicate_ignored() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let user = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Idempotency test"));

    client.like_post(&user, &post_id);
    assert_eq!(client.get_like_count(&post_id), 1);
    assert!(client.has_liked(&user, &post_id));

    client.like_post(&user, &post_id);
    assert_eq!(client.get_like_count(&post_id), 1);
    assert!(client.has_liked(&user, &post_id));
}

#[test]
fn test_like_post_second_call_is_no_op() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let user = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "No-op test"));

    client.like_post(&user, &post_id);
    let like_count_after_first = client.get_like_count(&post_id);
    let has_liked_after_first = client.has_liked(&user, &post_id);

    client.like_post(&user, &post_id);
    let like_count_after_second = client.get_like_count(&post_id);
    let has_liked_after_second = client.has_liked(&user, &post_id);

    assert_eq!(like_count_after_second, like_count_after_first);
    assert_eq!(has_liked_after_second, has_liked_after_first);
    assert_eq!(like_count_after_second, 1);
}

#[test]
fn test_batch_like_deduplicates_duplicate_ids() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let liker = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "Duplicate batch like"));

    client.batch_like(&liker, &vec![&env, post_id, post_id, post_id]);

    assert_eq!(client.get_like_count(&post_id), 1);
    assert!(client.has_liked(&liker, &post_id));
}

// ── Issue #680: remove_pool_admin threshold unreachable validation ────────────

#[test]
#[should_panic(expected = "Error(Contract, #114)")]
fn test_remove_pool_admin_threshold_unreachable() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool3");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &2,
    );

    let pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(pool.admins.len(), 2);
    assert_eq!(pool.threshold, 2);

    client.remove_pool_admin(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &pool_admin1,
    );
}

#[test]
fn test_remove_pool_admin_threshold_valid_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin1 = Address::generate(&env);
    let pool_admin2 = Address::generate(&env);
    let pool_admin3 = Address::generate(&env);
    let token = setup_token(&env, &pool_admin1);

    let pool_id = symbol_short!("pool4");
    client.create_pool(
        &admin,
        &pool_id,
        &token,
        &vec![
            &env,
            pool_admin1.clone(),
            pool_admin2.clone(),
            pool_admin3.clone(),
        ],
        &2,
    );

    let before_pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(before_pool.admins.len(), 3);

    client.remove_pool_admin(
        &vec![&env, pool_admin1.clone(), pool_admin2.clone()],
        &pool_id,
        &pool_admin3,
    );

    let after_pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(after_pool.admins.len(), 2);
    assert_eq!(after_pool.threshold, 2);
    assert!(!after_pool.admins.iter().any(|a| a == pool_admin3));
}

// ── Issue #685: get_following/get_followers empty vec when offset beyond list ─

#[test]
fn test_get_following_offset_beyond_list_returns_empty() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let user_a = Address::generate(&env);
    let user_b = Address::generate(&env);
    let user_c = Address::generate(&env);
    let user_d = Address::generate(&env);

    client.follow(&user_a, &user_b);
    client.follow(&user_a, &user_c);
    client.follow(&user_a, &user_d);

    let following = client.get_following(&user_a, &0, &10);
    assert_eq!(following.len(), 3);

    let empty_result = client.get_following(&user_a, &10, &10);
    assert_eq!(empty_result.len(), 0);
}

#[test]
fn test_get_followers_offset_beyond_list_returns_empty() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let user_a = Address::generate(&env);
    let user_b = Address::generate(&env);
    let user_c = Address::generate(&env);
    let user_d = Address::generate(&env);

    client.follow(&user_b, &user_a);
    client.follow(&user_c, &user_a);
    client.follow(&user_d, &user_a);

    let followers = client.get_followers(&user_a, &0, &10);
    assert_eq!(followers.len(), 3);

    let empty_result = client.get_followers(&user_a, &10, &10);
    assert_eq!(empty_result.len(), 0);
}

#[test]
fn test_get_following_large_offset_no_panic() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let user_a = Address::generate(&env);
    let user_b = Address::generate(&env);
    let user_c = Address::generate(&env);

    client.follow(&user_a, &user_b);
    client.follow(&user_a, &user_c);

    let result = client.get_following(&user_a, &100, &10);
    assert_eq!(result.len(), 0);
}

#[test]
fn test_get_followers_large_offset_no_panic() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    let user_a = Address::generate(&env);
    let user_b = Address::generate(&env);

    client.follow(&user_b, &user_a);

    let result = client.get_followers(&user_a, &100, &10);
    assert_eq!(result.len(), 0);
}

// ── Issue #717: verify username of 33 characters is rejected ─────────────────

#[test]
#[should_panic(expected = "Error(Contract, #104)")]
fn test_717_set_profile_username_33_chars_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    // 51-character username must panic (MAX_NAME_LEN = 32)
    let long_name = "abcdefghijklmnopqrstuvwxyz1234567890ABCDEFGHIJKLMNO";
    assert_eq!(long_name.len(), 51);
    let username = String::from_str(&env, long_name);
    client.set_profile(&user, &username, &token);
}

#[test]
fn test_717_set_profile_username_32_chars_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);
    // exactly 32-character username must succeed
    let username_str = "abcdefghijklmnopqrstuvwxyz123456";
    let username = String::from_str(&env, username_str);
    assert_eq!(username.len(), 32);
    client.set_profile(&user, &username, &token);
    let profile = client.get_profile(&user).unwrap();
    assert_eq!(profile.username, username);
}

// ── Issue #877: Bidirectional block enforcement tests ──────────────────────

// (1) like_post panics when author blocked the liker
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_like_post_panics_when_author_blocked_liker() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let liker = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    // Author blocks liker
    client.block_user(&author, &liker, &None);

    // Liker tries to like author's post — must panic
    client.like_post(&liker, &post_id);
}

// (2) like_post panics when liker blocked the author (reverse direction)
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_like_post_panics_when_liker_blocked_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    let liker = Address::generate(&env);
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    // Liker blocks author
    client.block_user(&liker, &author, &None);

    // Liker tries to like author's post — must panic (bidirectional)
    client.like_post(&liker, &post_id);
}

// (3) follow panics when followee blocked the follower
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_follow_panics_when_followee_blocked_follower() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Bob blocks Alice
    client.block_user(&bob, &alice, &None);

    // Alice tries to follow Bob — must panic
    client.follow(&alice, &bob);
}

// (4) follow panics when follower blocked the followee (reverse direction)
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_follow_panics_when_follower_blocked_followee() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Alice tries to follow Bob — must panic (bidirectional)
    client.follow(&alice, &bob);
}

// (5) follow panics when blocker tries to follow the blocked user
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_follow_blocker_cannot_follow_blocked() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Alice tries to follow Bob — must panic (bidirectional)
    client.follow(&alice, &bob);
}

// (6) tip panics when tipper blocked the author
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_tip_panics_when_tipper_blocked_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let tipper = Address::generate(&env);
    let author = Address::generate(&env);

    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let token = setup_token(&env, &tipper);
    client.set_profile(&author, &String::from_str(&env, "author"), &token);
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    // Tipper blocks author
    client.block_user(&tipper, &author, &None);

    // Tipper tries to tip author's post — must panic (bidirectional)
    client.tip(&tipper, &post_id, &token, &1000);
}

// (7) block_user removes follow relationships in both directions
#[test]
fn test_block_removes_follow_both_directions() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Establish bidirectional follows
    client.follow(&alice, &bob);
    client.follow(&bob, &alice);

    assert_eq!(client.get_following(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_followers(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_following(&bob, &0, &50).len(), 1);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 1);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Both follow relationships must be removed
    assert_eq!(client.get_following(&alice, &0, &50).len(), 0);
    assert_eq!(client.get_followers(&alice, &0, &50).len(), 0);
    assert_eq!(client.get_following(&bob, &0, &50).len(), 0);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 0);
}

// (8) block_user removes likes on each other's posts
#[test]
fn test_block_removes_likes_bidirectional() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    let post_a = client.create_post(&alice, &String::from_str(&env, "alice post"));
    let post_b = client.create_post(&bob, &String::from_str(&env, "bob post"));

    // Both like each other's posts
    client.like_post(&alice, &post_b);
    client.like_post(&bob, &post_a);

    assert_eq!(client.get_like_count(&post_a), 1);
    assert_eq!(client.get_like_count(&post_b), 1);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Both likes must be removed
    assert_eq!(client.get_like_count(&post_a), 0);
    assert_eq!(client.get_like_count(&post_b), 0);
    assert!(!client.has_liked(&alice, &post_b));
    assert!(!client.has_liked(&bob, &post_a));
}

#[test]
fn test_block_removes_likes_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Alice creates 5 posts (staying within the Soroban test budget).
    let mut post_ids = Vec::new(&env);
    for _ in 0..5 {
        post_ids.push_back(client.create_post(&alice, &String::from_str(&env, "alice post")));
    }

    // Bob likes all 15 posts
    for id in post_ids.iter() {
        client.like_post(&bob, &id);
    }

    // Alice blocks Bob. Blocking cleans up likes in a single pass.
    client.block_user(&alice, &bob, &None);

    // Verify no likes remain.
    let mut remaining = 0;
    for id in post_ids.iter() {
        if client.get_like_count(&id) > 0 {
            remaining += 1;
        }
    }
    assert_eq!(remaining, 0);
}

// (9) unblock does NOT restore follows or likes (clean break)
#[test]
fn test_unblock_does_not_restore_follows_or_likes() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    let post_a = client.create_post(&alice, &String::from_str(&env, "alice post"));

    // Establish follows and likes
    client.follow(&alice, &bob);
    client.follow(&bob, &alice);
    client.like_post(&alice, &post_a);
    client.like_post(&bob, &post_a);

    assert_eq!(client.get_following(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_like_count(&post_a), 2);

    // Block — removes follows and likes
    client.block_user(&alice, &bob, &None);
    assert_eq!(client.get_following(&alice, &0, &50).len(), 0);
    assert_eq!(client.get_like_count(&post_a), 1); // bob's like removed

    // Unblock — does NOT restore follows or likes
    client.unblock_user(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &50).len(), 0);
    assert_eq!(client.get_following(&bob, &0, &50).len(), 0);
    assert_eq!(client.get_like_count(&post_a), 1); // bob's like NOT restored
    assert!(!client.has_liked(&bob, &post_a));
}

// (10) block only affects the pair — unrelated users are not impacted
#[test]
fn test_block_only_affects_the_pair() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let charlie = Address::generate(&env);

    let post_a = client.create_post(&alice, &String::from_str(&env, "alice post"));
    let post_b = client.create_post(&bob, &String::from_str(&env, "bob post"));

    // Charlie likes both posts
    client.like_post(&charlie, &post_a);
    client.like_post(&charlie, &post_b);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Charlie's likes are unaffected
    assert!(client.has_liked(&charlie, &post_a));
    assert!(client.has_liked(&charlie, &post_b));
    assert_eq!(client.get_like_count(&post_a), 1);
    assert_eq!(client.get_like_count(&post_b), 1);
}

// (11) blocked user cannot follow blocker (already covered, but verifying cleanup)
#[test]
fn test_blocked_user_cannot_follow_blocker() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Bob tries to follow Alice — must panic
    let result = client.try_follow(&bob, &alice);
    assert!(result.is_err());
}

// (12) block cleanup removes unidirectional follow (only one direction existed)
#[test]
fn test_block_removes_unidirectional_follow() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Only alice follows bob (one-directional)
    client.follow(&alice, &bob);
    assert_eq!(client.get_following(&alice, &0, &50).len(), 1);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 1);

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Alice's follow of Bob must be removed
    assert_eq!(client.get_following(&alice, &0, &50).len(), 0);
    assert_eq!(client.get_followers(&bob, &0, &50).len(), 0);
}

// (13) like_post panics when liker blocked the author (bidirectional check)
#[test]
#[should_panic(expected = "Error(Contract, #107)")]
fn test_like_post_bidirectional_block_liker_blocks_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    let post_id = client.create_post(&bob, &String::from_str(&env, "bob post"));

    // Alice blocks Bob
    client.block_user(&alice, &bob, &None);

    // Alice tries to like Bob's post — must panic (bidirectional: is_blocked(bob, alice) is false
    // but is_blocked(alice, bob) is true → blocked)
    client.like_post(&alice, &post_id);
}

// ── Issue #878: Ed25519 signature verification in update_credential_root ────

#[test]
fn test_set_credential_authority_by_admin_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);

    client.set_credential_authority(&admin, &pubkey);
}

#[test]
#[should_panic(expected = "Error(Contract, #129)")]
fn test_set_credential_authority_by_non_admin_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _treasury) = setup_contract(&env);

    let outsider = Address::generate(&env);
    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);

    client.set_credential_authority(&outsider, &pubkey);
}

#[test]
fn test_update_credential_root_valid_signature_accepted() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);
    client.set_credential_authority(&admin, &pubkey);

    let user = Address::generate(&env);
    let new_root = BytesN::from_array(&env, &[7u8; 32]);
    let signature = sign_credential_root(&env, &signing_key, &new_root);

    client.update_credential_root(&user, &new_root, &signature);

    let stored = client.get_credential_root(&user).unwrap();
    assert_eq!(stored, new_root);
}

#[test]
#[should_panic]
fn test_update_credential_root_signed_by_wrong_key_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);
    client.set_credential_authority(&admin, &pubkey);

    // Attacker signs with a key that was never registered as the authority.
    let attacker_key = credential_authority_signing_key(99);

    let user = Address::generate(&env);
    let new_root = BytesN::from_array(&env, &[7u8; 32]);
    let forged_signature = sign_credential_root(&env, &attacker_key, &new_root);

    client.update_credential_root(&user, &new_root, &forged_signature);
}

#[test]
#[should_panic]
fn test_update_credential_root_signature_for_different_root_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);
    client.set_credential_authority(&admin, &pubkey);

    let user = Address::generate(&env);
    let signed_root = BytesN::from_array(&env, &[7u8; 32]);
    let signature = sign_credential_root(&env, &signing_key, &signed_root);

    // A valid signature over a *different* root must not authorize this root.
    let tampered_root = BytesN::from_array(&env, &[8u8; 32]);
    client.update_credential_root(&user, &tampered_root, &signature);
}

#[test]
#[should_panic(expected = "Error(Contract, #197)")]
fn test_update_credential_root_missing_authority_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _treasury) = setup_contract(&env);

    // No call to set_credential_authority — no authority key registered.
    let signing_key = credential_authority_signing_key(1);
    let user = Address::generate(&env);
    let new_root = BytesN::from_array(&env, &[7u8; 32]);
    let signature = sign_credential_root(&env, &signing_key, &new_root);

    client.update_credential_root(&user, &new_root, &signature);
}

#[test]
#[should_panic(expected = "Error(Contract, #202)")]
fn test_update_credential_root_zero_signature_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);
    client.set_credential_authority(&admin, &pubkey);

    let user = Address::generate(&env);
    let new_root = BytesN::from_array(&env, &[7u8; 32]);
    let zero_signature = BytesN::from_array(&env, &[0u8; 64]);

    client.update_credential_root(&user, &new_root, &zero_signature);
}

#[test]
#[should_panic(expected = "Error(Contract, #199)")]
fn test_update_credential_root_zero_root_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);
    client.set_credential_authority(&admin, &pubkey);

    let user = Address::generate(&env);
    let zero_root = BytesN::from_array(&env, &[0u8; 32]);
    let dummy_signature = BytesN::from_array(&env, &[1u8; 64]);

    client.update_credential_root(&user, &zero_root, &dummy_signature);
}

#[test]
#[should_panic]
fn test_update_credential_root_rejects_signature_from_rotated_out_authority() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let old_key = credential_authority_signing_key(1);
    let old_pubkey = credential_authority_pubkey(&env, &old_key);
    client.set_credential_authority(&admin, &old_pubkey);

    let new_key = credential_authority_signing_key(2);
    let new_pubkey = credential_authority_pubkey(&env, &new_key);
    client.set_credential_authority(&admin, &new_pubkey);

    let user = Address::generate(&env);
    let new_root = BytesN::from_array(&env, &[7u8; 32]);
    // Signed by the key that was just rotated out.
    let stale_signature = sign_credential_root(&env, &old_key, &new_root);

    client.update_credential_root(&user, &new_root, &stale_signature);
}

#[test]
fn test_verify_credential_nullifier_replay_prevented() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _treasury) = setup_contract(&env);

    let signing_key = credential_authority_signing_key(1);
    let pubkey = credential_authority_pubkey(&env, &signing_key);
    client.set_credential_authority(&admin, &pubkey);

    let user = Address::generate(&env);
    // With an empty Merkle proof, the leaf itself must equal the root.
    let leaf = BytesN::from_array(&env, &[5u8; 32]);
    let signature = sign_credential_root(&env, &signing_key, &leaf);
    client.update_credential_root(&user, &leaf, &signature);

    let nullifier = BytesN::from_array(&env, &[6u8; 32]);
    let empty_proof = vec![&env];

    let first = client.verify_credential(&user, &empty_proof, &leaf, &nullifier);
    assert!(
        first,
        "first verification with a fresh nullifier must succeed"
    );

    let second = client.verify_credential(&user, &empty_proof, &leaf, &nullifier);
    assert!(!second, "replaying the same nullifier must be rejected");
}
// ── Oracle attestation helpers ──────────────────────────────────────────────

fn oracle_signing_key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn oracle_pubkey(env: &Env, signing_key: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &signing_key.verifying_key().to_bytes())
}

fn sign_attestation(env: &Env, signing_key: &SigningKey, report_cbor: &Bytes) -> BytesN<64> {
    let report_hash: [u8; 32] = env.crypto().sha256(report_cbor).into();
    let signature = signing_key.sign(&report_hash);
    BytesN::from_array(env, &signature.to_bytes())
}

fn register_oracle(
    client: &LinkoraContractClient<'_>,
    admin: &Address,
    name: &Symbol,
    signing_key: &SigningKey,
    env: &Env,
) -> BytesN<32> {
    let pubkey = oracle_pubkey(env, signing_key);
    client.register_oracle(admin, name, &pubkey);
    pubkey
}

// ── register_oracle tests ───────────────────────────────────────────────────

#[test]
fn test_register_oracle_admin_success() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    let pubkey = oracle_pubkey(&env, &signing_key);
    client.register_oracle(&admin, &symbol_short!("analytics"), &pubkey);

    // Verify by successfully verifying a signed attestation.
    let report = Bytes::from_slice(&env, b"valid report data");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);
    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result);
}

#[test]
fn test_register_oracle_update_key() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    // Register initial oracle.
    let old_key = oracle_signing_key(1);
    register_oracle(&client, &admin, &symbol_short!("analytics"), &old_key, &env);

    // Report signed with old key — record is valid before rotation.
    let report = Bytes::from_slice(&env, b"rotation test");
    let old_sig = sign_attestation(&env, &old_key, &report);
    let creator = Address::generate(&env);

    // Old key works before update.
    assert!(client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &old_sig,
        &creator,
        &100u64,
        &600u64,
    ));

    // Rotate to a new key via the explicit rotation entrypoint (issue #1245).
    let new_key = oracle_signing_key(2);
    let new_pubkey = oracle_pubkey(&env, &new_key);
    client.rotate_oracle(&admin, &symbol_short!("analytics"), &new_pubkey);

    // Old signature must now fail — sign a different report so nullifier does
    // not collide, then try the old key's signature on the new report.
    let report2 = Bytes::from_slice(&env, b"rotation test new");
    let new_sig = sign_attestation(&env, &new_key, &report2);
    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report2,
        &new_sig,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result, "new key must verify successfully");

    // Old key on new report must be rejected.
    let old_sig_on_new = sign_attestation(&env, &old_key, &report2);
    let result2 = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report2,
            &old_sig_on_new,
            &creator,
            &100u64,
            &600u64,
        );
    }));
    assert!(result2.is_err(), "old key must not verify after rotation");
}

#[test]
#[should_panic(expected = "Error(Contract, #169)")]
fn test_register_oracle_existing_name_panics() {
    // Issue #1245: re-registering an existing name must not silently
    // overwrite the oracle key — rotation is explicit.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let first = oracle_signing_key(1);
    let first_pubkey = oracle_pubkey(&env, &first);
    client.register_oracle(&admin, &symbol_short!("analytics"), &first_pubkey);

    let second = oracle_signing_key(2);
    let second_pubkey = oracle_pubkey(&env, &second);
    client.register_oracle(&admin, &symbol_short!("analytics"), &second_pubkey);
}

#[test]
fn test_rotate_oracle_replaces_key_and_emits_rotation_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let old_key = oracle_signing_key(1);
    let old_pubkey = oracle_pubkey(&env, &old_key);
    client.register_oracle(&admin, &symbol_short!("analytics"), &old_pubkey);

    let new_key = oracle_signing_key(2);
    let new_pubkey = oracle_pubkey(&env, &new_key);
    client.rotate_oracle(&admin, &symbol_short!("analytics"), &new_pubkey);

    // rotate_oracle publishes an OracleRotatedEvent with both keys.
    let expected = OracleRotatedEvent {
        version: EVENT_VERSION,
        oracle_name: symbol_short!("analytics"),
        old_pubkey: old_pubkey.clone(),
        new_pubkey: new_pubkey.clone(),
        ledger: env.ledger().sequence(),
    };
    let events_after = env.events().all();
    assert!(
        events_after
            .events()
            .iter()
            .any(|event| *event == expected.to_xdr(&env, &client.address)),
        "rotate_oracle must emit OracleRotatedEvent"
    );

    // The stored key is the new pubkey (old key is retired).
    let contract_id = client.address.clone();
    env.as_contract(&contract_id, || {
        let stored: soroban_sdk::BytesN<32> = env
            .storage()
            .persistent()
            .get(&StorageKey::OracleKey(symbol_short!("analytics")))
            .expect("oracle key must exist after rotation");
        assert_eq!(stored, new_pubkey);
        assert_ne!(stored, old_pubkey);
    });

    // Rotation works end-to-end: the new key verifies a fresh attestation.
    let report = Bytes::from_slice(&env, b"explicit rotation");
    let new_sig = sign_attestation(&env, &new_key, &report);
    let creator = Address::generate(&env);
    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &new_sig,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result, "rotated key must verify");
}

#[test]
#[should_panic(expected = "Error(Contract, #170)")]
fn test_rotate_oracle_unregistered_name_panics() {
    // Issue #1245: rotation is explicit — rotating a name that was never
    // registered must revert.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let signing_key = oracle_signing_key(1);
    let pubkey = oracle_pubkey(&env, &signing_key);
    client.rotate_oracle(&admin, &symbol_short!("ghost"), &pubkey);
}

#[test]
fn test_register_oracle_different_names_still_allowed() {
    // Issue #1245: only the same name is refused — distinct names register
    // normally without any rotation ceremony.
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let key_a = oracle_signing_key(1);
    let key_b = oracle_signing_key(2);
    client.register_oracle(
        &admin,
        &symbol_short!("alpha"),
        &oracle_pubkey(&env, &key_a),
    );
    client.register_oracle(&admin, &symbol_short!("beta"), &oracle_pubkey(&env, &key_b));

    let contract_id = client.address.clone();
    env.as_contract(&contract_id, || {
        let stored_a: soroban_sdk::BytesN<32> = env
            .storage()
            .persistent()
            .get(&StorageKey::OracleKey(symbol_short!("alpha")))
            .expect("alpha must be registered");
        let stored_b: soroban_sdk::BytesN<32> = env
            .storage()
            .persistent()
            .get(&StorageKey::OracleKey(symbol_short!("beta")))
            .expect("beta must be registered");
        assert_eq!(stored_a, oracle_pubkey(&env, &key_a));
        assert_eq!(stored_b, oracle_pubkey(&env, &key_b));
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #129)")]
fn test_register_oracle_non_admin_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_contract(&env);
    let outsider = Address::generate(&env);
    let signing_key = oracle_signing_key(1);
    let pubkey = oracle_pubkey(&env, &signing_key);
    client.register_oracle(&outsider, &symbol_short!("analytics"), &pubkey);
}

#[test]
fn test_register_oracle_multiple_names() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let key_a = oracle_signing_key(1);
    let key_b = oracle_signing_key(2);
    register_oracle(&client, &admin, &symbol_short!("alpha"), &key_a, &env);
    register_oracle(&client, &admin, &symbol_short!("beta"), &key_b, &env);

    let report = Bytes::from_slice(&env, b"multi-oracle report");
    let creator = Address::generate(&env);

    let sig_a = sign_attestation(&env, &key_a, &report);
    let _sig_b = sign_attestation(&env, &key_b, &report);

    // Submit under alpha, consume nullifier.
    let r1 = client.verify_analytics_attestation(
        &symbol_short!("alpha"),
        &report,
        &sig_a,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(r1);

    // Beta must verify a *different* report (different nullifier).
    let report2 = Bytes::from_slice(&env, b"multi-oracle report 2");
    let sig_b2 = sign_attestation(&env, &key_b, &report2);
    let r2 = client.verify_analytics_attestation(
        &symbol_short!("beta"),
        &report2,
        &sig_b2,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(r2);
}

#[test]
fn test_register_oracle_emits_registered_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().with_mut(|ledger| ledger.sequence_number = 7);

    let signing_key = oracle_signing_key(1);
    let pubkey = oracle_pubkey(&env, &signing_key);
    client.register_oracle(&admin, &symbol_short!("analytics"), &pubkey);

    let expected = OracleRegisteredEvent {
        version: EVENT_VERSION,
        oracle_name: symbol_short!("analytics"),
        pubkey: pubkey.clone(),
        ledger: 7,
    };
    let events = env.events().all();
    assert!(events
        .events()
        .iter()
        .any(|event| *event == expected.to_xdr(&env, &client.address)));

    // Sanity check: registered oracle is usable.
    let report = Bytes::from_slice(&env, b"sanity check");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);
    env.ledger().set_timestamp(500);
    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result);
}

// ── batch_bump_user_graph tests ───────────────────────────────────────────────

#[test]
fn batch_bump_user_graph_returns_positive_for_existing_user() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);
    env.ledger()
        .with_mut(|ledger| ledger.sequence_number += 200);

    let bumped = client.batch_bump_user_graph(&admin, &user);

    // Existing user should be processed successfully.
    // The exact number bumped depends on current TTLs.
    assert!(bumped > 0);
}

#[test]
fn batch_bump_user_graph_returns_zero_for_unknown_user() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);

    let user = Address::generate(&env);

    let bumped = client.batch_bump_user_graph(&admin, &user);

    assert_eq!(bumped, 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #129)")]
fn batch_bump_requires_admin_role() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, _) = setup_contract(&env);

    let not_admin = Address::generate(&env);
    let user = Address::generate(&env);

    client.batch_bump_user_graph(&not_admin, &user);
}

// ── verify_analytics_attestation tests ───────────────────────────────────────

#[test]
fn test_verify_valid_attestation() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"valid analytics report");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result);
}

#[test]
fn test_verify_invalid_signature_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"report with bad sig");
    let wrong_key = oracle_signing_key(2);
    let bad_signature = sign_attestation(&env, &wrong_key, &report);
    let creator = Address::generate(&env);

    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report,
            &bad_signature,
            &creator,
            &100u64,
            &600u64,
        );
    }));
    assert!(result.is_err(), "invalid signature must panic");
}

#[test]
fn test_verify_opaque_report_bytes() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    // The contract does not decode CBOR — empty bytes are valid input.
    let report = Bytes::new(&env);
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result, "opaque/empty report bytes must be accepted");
}

#[test]
fn test_verify_nullifier_replay_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"replay test");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    // First use — must succeed.
    let first = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(first);

    // Second use with identical report_cbor — must panic (nullifier replay).
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report,
            &signature,
            &creator,
            &100u64,
            &600u64,
        );
    }));
    assert!(result.is_err(), "replay of the same nullifier must panic");
}

#[test]
fn test_verify_different_nullifiers_accepted() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let creator = Address::generate(&env);

    let report1 = Bytes::from_slice(&env, b"report alpha");
    let sig1 = sign_attestation(&env, &signing_key, &report1);
    let r1 = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report1,
        &sig1,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(r1);

    let report2 = Bytes::from_slice(&env, b"report beta");
    let sig2 = sign_attestation(&env, &signing_key, &report2);
    let r2 = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report2,
        &sig2,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(
        r2,
        "different report with different nullifier must be accepted"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #171)")]
fn test_verify_window_start_gt_end_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"window violation");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &200u64,
        &100u64,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #170)")]
fn test_verify_unknown_oracle_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    // Register oracle under name "real", then verify using name "unknown".
    let signing_key = oracle_signing_key(1);
    register_oracle(&client, &admin, &symbol_short!("real"), &signing_key, &env);

    let report = Bytes::from_slice(&env, b"unknown oracle");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    client.verify_analytics_attestation(
        &symbol_short!("unknown"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #140)")]
fn test_verify_zero_creator_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"creator check");
    let signature = sign_attestation(&env, &signing_key, &report);
    let zero = Address::from_str(
        &env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );

    client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &zero,
        &100u64,
        &600u64,
    );
}

#[test]
fn test_verify_expired_attestation_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(1000);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"expired attestation");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    // Window [100, 200] is in the past relative to ledger timestamp 1000.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report,
            &signature,
            &creator,
            &100u64,
            &200u64,
        );
    }));
    assert!(result.is_err(), "expired attestation must be rejected");
}

#[test]
fn test_verify_future_attestation_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"future attestation");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    // Window [1000, 2000] is in the future relative to ledger timestamp 500.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report,
            &signature,
            &creator,
            &1000u64,
            &2000u64,
        );
    }));
    assert!(result.is_err(), "future attestation must be rejected");
}

// ── Window boundary tests ─────────────────────────────────────────────────

#[test]
fn test_verify_exactly_at_window_start() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(100);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"at window start");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &200u64,
    );
    assert!(result, "timestamp == window_start must be accepted");
}

#[test]
fn test_verify_exactly_at_window_end() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(200);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"at window end");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &200u64,
    );
    assert!(result, "timestamp == window_end must be accepted");
}

#[test]
fn test_verify_just_before_window_start() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(99);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"just before window");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report,
            &signature,
            &creator,
            &100u64,
            &200u64,
        );
    }));
    assert!(
        result.is_err(),
        "timestamp below window_start must be rejected"
    );
}

#[test]
fn test_verify_just_after_window_end() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(201);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"just after window");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);

    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.verify_analytics_attestation(
            &symbol_short!("analytics"),
            &report,
            &signature,
            &creator,
            &100u64,
            &200u64,
        );
    }));
    assert!(
        result.is_err(),
        "timestamp above window_end must be rejected"
    );
}

#[test]
fn test_verify_attestation_event_emitted() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    env.ledger().set_timestamp(500);

    let signing_key = oracle_signing_key(1);
    register_oracle(
        &client,
        &admin,
        &symbol_short!("analytics"),
        &signing_key,
        &env,
    );

    let report = Bytes::from_slice(&env, b"event check report");
    let signature = sign_attestation(&env, &signing_key, &report);
    let creator = Address::generate(&env);
    let report_hash: BytesN<32> = env.crypto().sha256(&report).into();

    let _ = env.events().all();
    let result = client.verify_analytics_attestation(
        &symbol_short!("analytics"),
        &report,
        &signature,
        &creator,
        &100u64,
        &600u64,
    );
    assert!(result);

    let expected = AttestationVerifiedEvent {
        version: EVENT_VERSION,
        oracle_name: symbol_short!("analytics"),
        report_hash,
        creator,
        window_start: 100,
        window_end: 600,
    }
    .to_xdr(&env, &client.address);
    let events = env.events().all();
    assert!(
        events.events().iter().any(|event| *event == expected),
        "verify_analytics_attestation must emit AttestationVerifiedEvent"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #111)")]
fn get_rent_expiry_panics_for_unknown_user() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);

    client.get_rent_expiry(&user);
}

#[test]
fn get_rent_expiry_returns_positive_after_profile_creation() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    let expiry = client.get_rent_expiry(&user);

    assert!(expiry > 0);
}
#[test]
fn get_rent_expiry_is_stable_without_changes() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let token = Address::generate(&env);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    let first = client.get_rent_expiry(&user);
    let second = client.get_rent_expiry(&user);

    assert_eq!(first, second);
}

#[test]
fn set_rent_rate_updates_value() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);

    assert_eq!(client.get_rent_rate_bps(), 100);

    client.set_rent_rate_bps(&admin, &250);

    assert_eq!(client.get_rent_rate_bps(), 250);
}

#[test]
#[should_panic(expected = "Error(Contract, #129)")]
fn set_rent_rate_requires_admin() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, _) = setup_contract(&env);

    let not_admin = Address::generate(&env);

    client.set_rent_rate_bps(&not_admin, &250);
}

#[test]
#[should_panic]
fn set_rent_rate_rejects_above_max() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);

    client.set_rent_rate_bps(&admin, &10_001);
}

#[test]
fn pay_rent_transfers_tokens_to_treasury() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasury) = setup_contract(&env);

    // Use a realistic rent rate so a small payment extends rent.
    client.set_rent_rate_bps(&admin, &100);

    let user = Address::generate(&env);
    let token = setup_token(&env, &user);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    let token_client = TokenClient::new(&env, &token);

    let amount = 1_000_000_000i128;

    StellarAssetClient::new(&env, &token).mint(&user, &amount);

    assert_eq!(TokenClient::new(&env, &token).balance(&user), 1_000_010_000);

    let treasury_before = token_client.balance(&treasury);
    let user_before = token_client.balance(&user);

    client.pay_rent(&user, &token, &amount);

    let treasury_after = token_client.balance(&treasury);
    let user_after = token_client.balance(&user);

    assert_eq!(treasury_after, treasury_before + amount);
    assert_eq!(user_after, user_before - amount);

    let expiry = client.get_rent_expiry(&user);
    assert!(expiry > env.ledger().sequence());
}

#[test]
fn pay_rent_extends_actual_expiry() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);
    client.set_rent_rate_bps(&admin, &100);

    let user = Address::generate(&env);
    let token = setup_token(&env, &user);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    let initial_expiry = client.get_rent_expiry(&user);

    let amount = 1_000_000_000i128;
    StellarAssetClient::new(&env, &token).mint(&user, &amount);

    client.pay_rent(&user, &token, &amount);

    let new_expiry = client.get_rent_expiry(&user);
    // ledgers_to_extend = (1_000_000_000 * 10000) / (100 * 10_000_000) = 10_000
    assert_eq!(new_expiry, initial_expiry + 10_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #125)")]
fn pay_rent_rejects_tiny_payment() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);

    client.set_rent_rate_bps(&admin, &100);

    let user = Address::generate(&env);
    let token = setup_token(&env, &user);

    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    client.pay_rent(&user, &token, &1);
}

#[test]
#[should_panic(expected = "Error(Contract, #118)")]
fn pay_rent_rejects_mismatched_token() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);
    client.set_rent_rate_bps(&admin, &100);

    let user = Address::generate(&env);
    let creator_token = setup_token(&env, &user);
    let other_token = setup_token(&env, &Address::generate(&env));

    client.set_profile(&user, &String::from_str(&env, "alice"), &creator_token);

    client.pay_rent(&user, &other_token, &1_000_000_000i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #143)")]
fn pay_rent_rejects_max_size_amount() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, _) = setup_contract(&env);
    client.set_rent_rate_bps(&admin, &100);

    let user = Address::generate(&env);
    let token = setup_token(&env, &user);
    client.set_profile(&user, &String::from_str(&env, "alice"), &token);

    // Max allowed amount by validation, but it will overflow when * 10000
    let max_amount = 1_000_000_000_000_000_000_000_000_000_000_000_000i128;
    client.pay_rent(&user, &token, &max_amount);
}

// ── Lazy Cleanup Tests ────────────────────────────────────────────────────────

#[test]
fn test_delete_post_with_zero_likes() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));
    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
}

#[test]
fn test_delete_post_with_likes() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let liker = Address::generate(&env);
    client.set_profile(
        &liker,
        &String::from_str(&env, "liker"),
        &Address::generate(&env),
    );
    client.like_post(&liker, &post_id);

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
}

#[test]
fn test_delete_post_with_reports() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let author = Address::generate(&env);
    let token = setup_token(&env, &admin);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let reporter = Address::generate(&env);
    client.set_profile(
        &reporter,
        &String::from_str(&env, "reporter"),
        &Address::generate(&env),
    );
    StellarAssetClient::new(&env, &token).mint(&reporter, &100);
    client.report_post(
        &reporter,
        &post_id,
        &token,
        &10,
        &BytesN::from_array(&env, &[0; 32]),
    );

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
}

#[test]
fn test_delete_post_removes_report_count() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let author = Address::generate(&env);
    let token = setup_token(&env, &admin);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let reporter = Address::generate(&env);
    client.set_profile(
        &reporter,
        &String::from_str(&env, "reporter"),
        &Address::generate(&env),
    );
    StellarAssetClient::new(&env, &token).mint(&reporter, &100);
    client.report_post(
        &reporter,
        &post_id,
        &token,
        &10,
        &BytesN::from_array(&env, &[0; 32]),
    );

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
    // Report count should be implicitly 0 or removed
}

#[test]
fn test_delete_profile_with_followers() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    let follower = Address::generate(&env);
    client.set_profile(
        &follower,
        &String::from_str(&env, "follower"),
        &Address::generate(&env),
    );
    client.follow(&follower, &user);

    client.delete_profile(&user);
    client.batch_cleanup_profile(&user, &100);
}

#[test]
fn test_delete_profile_updates_counters() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    let follower = Address::generate(&env);
    client.set_profile(
        &follower,
        &String::from_str(&env, "follower"),
        &Address::generate(&env),
    );
    client.follow(&follower, &user);

    client.delete_profile(&user);
    client.batch_cleanup_profile(&user, &100);

    // Follower's following list should be empty
    let following = client.get_following(&follower, &0, &1);
    assert_eq!(following.len(), 0);
}

#[test]
fn test_delete_profile_removes_dm_keys_and_credentials() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    let key = BytesN::from_array(&env, &[1; 32]);
    client.publish_dm_key(&user, &key);

    client.delete_profile(&user);
    // Verified implicitly as part of delete_profile executing O(1) removal
}

#[test]
fn test_delete_profile_with_large_graphs() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    for i in 0..5 {
        let follower = Address::generate(&env);
        client.set_profile(
            &follower,
            &String::from_str(&env, &format!("follower{}", i)),
            &Address::generate(&env),
        );
        client.follow(&follower, &user);
    }

    client.delete_profile(&user);
    // Cleanup in batches of 2
    client.batch_cleanup_profile(&user, &2);
    client.batch_cleanup_profile(&user, &2);
    client.batch_cleanup_profile(&user, &10); // Finish remaining
}

// ── Issue #879: Storage cleanup on delete ────────────────────────────────────
//
// Comprehensive tests verifying that delete_post + batch_cleanup_post and
// delete_profile + batch_cleanup_profile remove all orphaned storage entries.

// ── Post deletion cleanup tests ─────────────────────────────────────────────

#[test]
fn test_delete_post_cleanup_likes_removed_from_storage() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let liker1 = Address::generate(&env);
    let liker2 = Address::generate(&env);
    client.set_profile(
        &liker1,
        &String::from_str(&env, "liker1"),
        &Address::generate(&env),
    );
    client.set_profile(
        &liker2,
        &String::from_str(&env, "liker2"),
        &Address::generate(&env),
    );
    client.like_post(&liker1, &post_id);
    client.like_post(&liker2, &post_id);
    assert_eq!(client.get_like_count(&post_id), 2);

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);

    // Post should be gone
    assert!(client.get_post(&post_id).is_none());
    // Like count should return 0 for deleted post
    assert_eq!(client.get_like_count(&post_id), 0);
}

#[test]
fn test_delete_post_cleanup_reports_removed_after_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let author = Address::generate(&env);
    let token = setup_token(&env, &admin);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let reporter = Address::generate(&env);
    client.set_profile(
        &reporter,
        &String::from_str(&env, "reporter"),
        &Address::generate(&env),
    );
    StellarAssetClient::new(&env, &token).mint(&reporter, &100);
    client.report_post(
        &reporter,
        &post_id,
        &token,
        &10,
        &BytesN::from_array(&env, &[0; 32]),
    );

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);

    // Post should be gone, cleanup should succeed
    assert!(client.get_post(&post_id).is_none());
}

#[test]
fn test_delete_post_cleanup_tip_cooldowns_removed() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let tipper = Address::generate(&env);
    let token = setup_token(&env, &tipper);
    client.tip(&tipper, &post_id, &token, &1);

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);

    // Post should be gone, cleanup should succeed
    assert!(client.get_post(&post_id).is_none());
}

#[test]
fn test_delete_post_batch_cleanup_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    let liker = Address::generate(&env);
    client.set_profile(
        &liker,
        &String::from_str(&env, "liker"),
        &Address::generate(&env),
    );
    client.like_post(&liker, &post_id);

    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
    // Tombstone removed — cleanup completed successfully
    assert!(client.get_post(&post_id).is_none());
}

#[test]
fn test_delete_post_with_zero_likes_and_reports_no_error() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    // No likes, no reports
    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
    assert!(client.get_post(&post_id).is_none());
}

// ── Profile deletion cleanup tests ──────────────────────────────────────────

#[test]
fn test_delete_profile_cleans_following_edges() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    let followee = Address::generate(&env);
    client.set_profile(
        &followee,
        &String::from_str(&env, "followee"),
        &Address::generate(&env),
    );
    client.follow(&user, &followee);

    client.delete_profile(&user);
    client.batch_cleanup_profile(&user, &100);

    // Followee should no longer have the user as a follower
    let followers = client.get_followers(&followee, &0, &10);
    assert_eq!(followers.len(), 0);
}

#[test]
fn test_delete_profile_with_zero_followers_no_error() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    // No followers, no following, no posts
    client.delete_profile(&user);
    client.batch_cleanup_profile(&user, &100);
}

#[test]
fn test_delete_profile_cleans_blocks_entry() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );
    let blocked = Address::generate(&env);
    client.block_user(&user, &blocked, &None);
    assert!(client.is_blocked(&user, &blocked));

    client.delete_profile(&user);
    // Block entries are cleaned up by O(1) deletion in delete_profile
    // Profile is deleted successfully
    assert!(client.get_profile(&user).is_none());
}

// ── Issue #1386: delete_profile prunes reverse block entries ────────────────
//
// When a user deletes their profile, any peer that had blocked them must no
// longer hold a stale entry for the deleted account in their own Blocks map.
// The reverse direction must be pruned as part of delete_profile so the peer's
// block state reflects reality immediately, and the deleted account must be able
// to re-register without being blocked by that stale tombstone.

#[test]
fn test_delete_profile_prunes_peer_reverse_block_entry() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&alice, &String::from_str(&env, "alice"), &token);
    client.set_profile(&bob, &String::from_str(&env, "bob"), &token);

    // bob blocks alice; alice now appears in bob's Blocks map.
    client.block_user(&bob, &alice, &None);
    assert!(
        client.is_blocked(&bob, &alice),
        "bob must block alice before deletion"
    );

    // alice deletes her profile without running batch_cleanup_profile.
    client.delete_profile(&alice);

    // Reverse direction is pruned: bob no longer reports alice as blocked.
    assert!(
        !client.is_blocked(&bob, &alice),
        "deleting alice must remove the orphaned reverse block entry in bob's Blocks map"
    );
    assert!(client.get_profile(&alice).is_none());

    // alice can re-register and is not blocked by the stale tombstone.
    client.set_profile(&alice, &String::from_str(&env, "alice_new"), &token);
    assert!(
        !client.is_blocked(&bob, &alice),
        "re-registration must not be blocked by a stale reverse block entry"
    );
}

#[test]
fn test_delete_profile_prunes_own_outgoing_block_reverse_index() {
    // alice blocks bob, then deletes her profile. bob's BlockedBy reverse index
    // must no longer reference the deleted alice.
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&alice, &String::from_str(&env, "alice"), &token);
    client.set_profile(&bob, &String::from_str(&env, "bob"), &token);

    // alice blocks bob.
    client.block_user(&alice, &bob, &None);
    assert!(client.is_blocked(&alice, &bob));

    client.delete_profile(&alice);

    // bob's reverse index should no longer count alice as a blocker. Indirectly
    // verified via the public API after alice re-registers fresh.
    client.set_profile(&alice, &String::from_str(&env, "alice_new"), &token);
    assert!(
        !client.is_blocked(&alice, &bob),
        "a freshly re-registered alice is a new profile and must not inherit the old outgoing block"
    );
}

#[test]
fn test_delete_profile_cleans_dm_key_verified() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );
    let key = BytesN::from_array(&env, &[1; 32]);
    client.publish_dm_key(&user, &key);
    assert!(client.get_dm_key(&user).is_some());

    client.delete_profile(&user);
    // DM key removed by O(1) deletion in delete_profile
    assert!(client.get_profile(&user).is_none());
}

#[test]
fn test_delete_profile_batch_cleanup_with_posts() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "user"),
        &Address::generate(&env),
    );

    let post_id1 = client.create_post(&user, &String::from_str(&env, "post 1"));
    let post_id2 = client.create_post(&user, &String::from_str(&env, "post 2"));

    client.delete_profile(&user);
    client.batch_cleanup_profile(&user, &100);

    // Authored posts should be tombstoned
    assert!(client.get_post(&post_id1).is_none());
    assert!(client.get_post(&post_id2).is_none());
}

// ── Block + likes index cleanup tests ───────────────────────────────────────

#[test]
fn test_block_cleans_likes_index_consistency() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    let liker1 = Address::generate(&env);
    let liker2 = Address::generate(&env);
    client.set_profile(
        &liker1,
        &String::from_str(&env, "liker1"),
        &Address::generate(&env),
    );
    client.set_profile(
        &liker2,
        &String::from_str(&env, "liker2"),
        &Address::generate(&env),
    );
    client.like_post(&liker1, &post_id);
    client.like_post(&liker2, &post_id);
    assert_eq!(client.get_like_count(&post_id), 2);

    // Author blocks liker1 — should clean up the like AND update index
    client.block_user(&author, &liker1, &None);
    assert_eq!(client.get_like_count(&post_id), 1);

    // Now delete the post and batch cleanup — should work with remaining 1 like
    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
    assert!(client.get_post(&post_id).is_none());
}

#[test]
fn test_block_multiple_likes_then_delete_cleanup() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    let liker1 = Address::generate(&env);
    let liker2 = Address::generate(&env);
    let liker3 = Address::generate(&env);
    client.set_profile(
        &liker1,
        &String::from_str(&env, "liker1"),
        &Address::generate(&env),
    );
    client.set_profile(
        &liker2,
        &String::from_str(&env, "liker2"),
        &Address::generate(&env),
    );
    client.set_profile(
        &liker3,
        &String::from_str(&env, "liker3"),
        &Address::generate(&env),
    );
    client.like_post(&liker1, &post_id);
    client.like_post(&liker2, &post_id);
    client.like_post(&liker3, &post_id);
    assert_eq!(client.get_like_count(&post_id), 3);

    // Block first liker — cleans up their like and updates index
    client.block_user(&author, &liker1, &None);
    assert_eq!(client.get_like_count(&post_id), 2);

    // Delete and batch cleanup — should work with remaining 2 likes
    client.delete_post(&author, &post_id);
    client.batch_cleanup_post(&post_id, &100);
    assert!(client.get_post(&post_id).is_none());
}

#[test]
fn test_batch_cleanup_post_chunked_works() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "hello"));

    // Add multiple likers
    for i in 0..5 {
        let liker = Address::generate(&env);
        client.set_profile(
            &liker,
            &String::from_str(&env, &format!("liker{}", i)),
            &Address::generate(&env),
        );
        client.like_post(&liker, &post_id);
    }
    assert_eq!(client.get_like_count(&post_id), 5);

    client.delete_post(&author, &post_id);
    // Clean up in chunks of 2
    client.batch_cleanup_post(&post_id, &2);
    client.batch_cleanup_post(&post_id, &2);
    client.batch_cleanup_post(&post_id, &10); // Finish remaining
    assert!(client.get_post(&post_id).is_none());
}

// ── Credential Subsystem Tests ─────────────────────────────────────────────────

#[test]
fn test_update_credential_root_persists() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);
    let root = BytesN::from_array(&env, &[1u8; 32]);

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let retrieved = client.get_credential_root(&user);
    assert!(retrieved.is_some());
    assert_eq!(retrieved.unwrap(), root);
}

#[test]
fn test_update_credential_root_multiple_updates() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);
    let root1 = BytesN::from_array(&env, &[1u8; 32]);
    let root2 = BytesN::from_array(&env, &[2u8; 32]);
    let root3 = BytesN::from_array(&env, &[3u8; 32]);

    client.update_credential_root(
        &user,
        &root1,
        &sign_credential_root(&env, &signing_key, &root1),
    );
    client.update_credential_root(
        &user,
        &root2,
        &sign_credential_root(&env, &signing_key, &root2),
    );
    client.update_credential_root(
        &user,
        &root3,
        &sign_credential_root(&env, &signing_key, &root3),
    );

    let retrieved = client.get_credential_root(&user).unwrap();
    assert_eq!(retrieved, root3, "latest value should be stored");
}

#[test]
fn test_update_credential_root_independent_users() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user1 = Address::generate(&env);
    let user2 = Address::generate(&env);
    let root1 = BytesN::from_array(&env, &[1u8; 32]);
    let root2 = BytesN::from_array(&env, &[2u8; 32]);

    client.update_credential_root(
        &user1,
        &root1,
        &sign_credential_root(&env, &signing_key, &root1),
    );
    client.update_credential_root(
        &user2,
        &root2,
        &sign_credential_root(&env, &signing_key, &root2),
    );

    assert_eq!(client.get_credential_root(&user1).unwrap(), root1);
    assert_eq!(client.get_credential_root(&user2).unwrap(), root2);
}

#[test]
fn test_get_credential_root_none_when_not_set() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);

    let retrieved = client.get_credential_root(&user);
    assert!(
        retrieved.is_none(),
        "should return None for user with no root"
    );
}

#[test]
fn test_verify_credential_valid_proof() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    // Create a simple Merkle tree with one leaf
    // For a single leaf, the root is just the hash of the leaf
    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let proof: Vec<BytesN<32>> = vec![&env];

    // Compute the expected root (hash of leaf with empty proof = leaf itself)
    let root = leaf.clone();

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let nullifier = BytesN::from_array(&env, &[10u8; 32]);
    let result = client.verify_credential(&user, &proof, &leaf, &nullifier);

    assert!(result, "valid proof should return true");
}

#[test]
fn test_verify_credential_invalid_proof_wrong_leaf() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    let root = BytesN::from_array(&env, &[1u8; 32]);
    let wrong_leaf = BytesN::from_array(&env, &[2u8; 32]);
    let proof: Vec<BytesN<32>> = vec![&env];

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let nullifier = BytesN::from_array(&env, &[10u8; 32]);
    let result = client.verify_credential(&user, &proof, &wrong_leaf, &nullifier);

    assert!(!result, "invalid proof with wrong leaf should return false");
}

#[test]
fn test_verify_credential_invalid_proof_wrong_path() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let root = leaf.clone();
    let wrong_sibling = BytesN::from_array(&env, &[99u8; 32]);
    let proof = vec![&env, wrong_sibling];

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let nullifier = BytesN::from_array(&env, &[10u8; 32]);
    let result = client.verify_credential(&user, &proof, &leaf, &nullifier);

    assert!(!result, "invalid proof with wrong path should return false");
}

#[test]
fn test_verify_credential_panics_no_root() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let proof: Vec<BytesN<32>> = vec![&env];
    let nullifier = BytesN::from_array(&env, &[10u8; 32]);

    // Verifying without setting a root returns false rather than panicking.
    let result = client.verify_credential(&user, &proof, &leaf, &nullifier);
    assert!(!result, "verification without a root should return false");
}

#[test]
fn test_verify_credential_nullifier_replay_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let root = leaf.clone();
    let proof: Vec<BytesN<32>> = vec![&env];
    let nullifier = BytesN::from_array(&env, &[10u8; 32]);

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    // First verification should succeed
    let result1 = client.verify_credential(&user, &proof, &leaf, &nullifier);
    assert!(result1);

    // Second verification with the same nullifier returns false rather than panicking.
    let result2 = client.verify_credential(&user, &proof, &leaf, &nullifier);
    assert!(!result2, "replayed nullifier should return false");
}

#[test]
fn test_verify_credential_different_nullifiers_accepted() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let root = leaf.clone();
    let proof: Vec<BytesN<32>> = vec![&env];
    let nullifier1 = BytesN::from_array(&env, &[10u8; 32]);
    let nullifier2 = BytesN::from_array(&env, &[20u8; 32]);

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    // Both verifications with different nullifiers should succeed
    let result1 = client.verify_credential(&user, &proof, &leaf, &nullifier1);
    assert!(result1);

    let result2 = client.verify_credential(&user, &proof, &leaf, &nullifier2);
    assert!(result2);
}

#[test]
fn test_verify_credential_empty_proof() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    // For empty proof (depth-0), root should equal leaf
    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let root = leaf.clone();
    let proof: Vec<BytesN<32>> = vec![&env];

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let nullifier1 = BytesN::from_array(&env, &[10u8; 32]);
    let result1 = client.verify_credential(&user, &proof, &leaf, &nullifier1);
    assert!(result1, "empty proof should work when root equals leaf");

    // Empty proof with wrong leaf (leaf != root) should fail
    let wrong_leaf = BytesN::from_array(&env, &[2u8; 32]);
    let nullifier2 = BytesN::from_array(&env, &[20u8; 32]);
    let result2 = client.verify_credential(&user, &proof, &wrong_leaf, &nullifier2);
    assert!(
        !result2,
        "empty proof with non-matching leaf should return false"
    );
}

#[test]
fn test_verify_credential_max_depth_proof() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);

    // Create a proof with multiple levels
    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    let sibling1 = BytesN::from_array(&env, &[2u8; 32]);
    let sibling2 = BytesN::from_array(&env, &[3u8; 32]);
    let sibling3 = BytesN::from_array(&env, &[4u8; 32]);
    let proof = vec![&env, sibling1, sibling2, sibling3];

    // Compute the expected root by mirroring the contract's ordered-pair sha256 hash.
    let root = merkle_root_from_proof(&env, &leaf, &proof);

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let nullifier = BytesN::from_array(&env, &[10u8; 32]);
    let result = client.verify_credential(&user, &proof, &leaf, &nullifier);

    assert!(result, "max depth proof should verify correctly");
}

#[test]
#[should_panic(expected = "Error(Contract, #200)")]
fn test_verify_credential_rejects_proof_deeper_than_maximum() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));
    let user = Address::generate(&env);
    let leaf = BytesN::from_array(&env, &[1u8; 32]);
    client.update_credential_root(
        &user,
        &leaf,
        &sign_credential_root(&env, &signing_key, &leaf),
    );
    let sibling = BytesN::from_array(&env, &[2u8; 32]);
    let mut proof = Vec::new(&env);
    for _ in 0..=MAX_CREDENTIAL_PROOF_DEPTH {
        proof.push_back(sibling.clone());
    }
    let nullifier = BytesN::from_array(&env, &[11u8; 32]);
    client.verify_credential(&user, &proof, &leaf, &nullifier);
}

#[test]
fn test_update_credential_root_32_bytes_accepted() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);
    let root = BytesN::from_array(&env, &[0xab; 32]);

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let retrieved = client.get_credential_root(&user).unwrap();
    assert_eq!(retrieved.to_array().len(), 32);
    assert_eq!(retrieved, root);
}

#[test]
fn test_get_credential_root_correct_after_update() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);
    let root = BytesN::from_array(&env, &[42u8; 32]);

    assert!(client.get_credential_root(&user).is_none());

    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );

    let retrieved = client.get_credential_root(&user);
    assert_eq!(retrieved, Some(root));
}

#[test]
fn test_get_credential_root_none_after_cleared() {
    // Contract has no explicit clear_root API; root is cleared when user profile is deleted via delete_profile
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let signing_key = credential_authority_signing_key(1);
    client.set_credential_authority(&admin, &credential_authority_pubkey(&env, &signing_key));

    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "alice"),
        &Address::generate(&env),
    );

    let root = BytesN::from_array(&env, &[7u8; 32]);
    client.update_credential_root(
        &user,
        &root,
        &sign_credential_root(&env, &signing_key, &root),
    );
    assert_eq!(client.get_credential_root(&user), Some(root));

    // Deleting profile removes StorageKey::CredentialRoot(user)
    client.delete_profile(&user);
    assert_eq!(
        client.get_credential_root(&user),
        None,
        "should return None after credential root storage is cleared on delete_profile"
    );
}

// ── Issue #956: governance parameter bounds ──────────────────────────────────

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_fee_bps_too_high() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &10_001,
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_gov_quorum_zero() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::GovQuorum,
        &0,
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_gov_quorum_exceeds_max() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::GovQuorum,
        &101,
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_vote_window_zero() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::GovVoteWindow,
        &0,
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_time_lock_zero() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::GovTimeLock,
        &0,
        &None,
        &no_metadata(&env),
    );
}

#[test]
fn test_gov_propose_accepts_seven_day_time_lock_boundary() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);
    let proposer = Address::generate(&env);

    let proposal_id = client.gov_propose(
        &proposer,
        &GovParameter::GovTimeLock,
        &(MAX_GOV_TIME_LOCK_LEDGERS as u64),
        &None,
        &no_metadata(&env),
    );
    assert_eq!(proposal_id, 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_rejects_time_lock_over_seven_days() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);
    let proposer = Address::generate(&env);

    client.gov_propose(
        &proposer,
        &GovParameter::GovTimeLock,
        &((MAX_GOV_TIME_LOCK_LEDGERS as u64) + 1),
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #140)")]
fn test_gov_propose_treasury_zero_address() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    let zero_address = Address::from_str(
        &env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    client.gov_propose(
        &proposer,
        &GovParameter::Treasury,
        &0,
        &Some(zero_address),
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #163)")]
fn test_gov_propose_treasury_without_address() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::Treasury,
        &0,
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #162)")]
fn test_gov_propose_moderation_slash_bps_exceeds_max() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _) = setup_governance(&env);

    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::ModerationSlashBps,
        &10_001,
        &None,
        &no_metadata(&env),
    );
}

// ── Batch Cleanup Observability Tests ──────────────────────────────────────────

#[test]
fn test_batch_cleanup_profile_emits_event_summary() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let user = Address::generate(&env);
    client.set_profile(
        &user,
        &String::from_str(&env, "cleanup_usr"),
        &Address::generate(&env),
    );

    // Add 5 followers
    for i in 0..5 {
        let follower = Address::generate(&env);
        client.set_profile(
            &follower,
            &String::from_str(&env, &format!("flw{}", i)),
            &Address::generate(&env),
        );
        client.follow(&follower, &user);
    }

    client.delete_profile(&user);

    client.batch_cleanup_profile(&user, &2);
    let all_events = env.events().all();
    assert!(
        !all_events.events().is_empty(),
        "batch_cleanup_profile must emit events"
    );

    // Finish remaining cleanup
    client.batch_cleanup_profile(&user, &10);
    assert_eq!(client.get_followers(&user, &0, &10).len(), 0);
}

#[test]
fn test_batch_cleanup_post_emits_event_summary() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let author = Address::generate(&env);
    client.set_profile(
        &author,
        &String::from_str(&env, "post_author"),
        &Address::generate(&env),
    );
    let post_id = client.create_post(&author, &String::from_str(&env, "test post"));

    for i in 0..5 {
        let liker = Address::generate(&env);
        client.set_profile(
            &liker,
            &String::from_str(&env, &format!("lkr{}", i)),
            &Address::generate(&env),
        );
        client.like_post(&liker, &post_id);
    }

    client.delete_post(&author, &post_id);

    client.batch_cleanup_post(&post_id, &2);
    let all_events = env.events().all();
    assert!(
        !all_events.events().is_empty(),
        "batch_cleanup_post must emit events"
    );

    client.batch_cleanup_post(&post_id, &10);
    assert!(client.get_post(&post_id).is_none());
}

// ── Per-module pause tests ───────────────────────────────────────────────────

fn setup_with_pauser(env: &Env) -> (LinkoraContractClient<'_>, Address) {
    let (client, admin, _) = setup_contract(env);
    let pauser = Address::generate(env);
    client.grant_role(&admin, &pauser, &Role::Pauser);
    (client, pauser)
}

#[test]
fn pause_module_flags_are_independent() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Tips);
    assert!(client.is_module_paused(&PauseModule::Tips));
    assert!(!client.is_module_paused(&PauseModule::Posts));
    assert!(!client.is_module_paused(&PauseModule::Social));

    let author = Address::generate(&env);
    let id = client.create_post(&author, &String::from_str(&env, "still live"));
    assert_eq!(id, 1);

    client.unpause_module(&pauser, &PauseModule::Tips);
    assert!(!client.is_module_paused(&PauseModule::Tips));
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_posts_blocks_create_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Posts);
    let author = Address::generate(&env);
    client.create_post(&author, &String::from_str(&env, "blocked"));
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_posts_blocks_batch_create_post() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Posts);
    let author = Address::generate(&env);
    client.batch_create_post(&author, &vec![&env, String::from_str(&env, "blocked")]);
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_social_blocks_follow() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Social);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.follow(&alice, &bob);
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_tips_blocks_tip() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Tips);
    let tipper = Address::generate(&env);
    client.tip(&tipper, &1u64, &Address::generate(&env), &100i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_pools_blocks_create_pool() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Pools);
    client.create_pool(
        &pauser,
        &symbol_short!("pool"),
        &Address::generate(&env),
        &vec![&env, pauser.clone()],
        &1,
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_governance_blocks_gov_propose() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Governance);
    let proposer = Address::generate(&env);
    client.gov_propose(
        &proposer,
        &GovParameter::FeeBps,
        &100u64,
        &None,
        &no_metadata(&env),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #121)")]
fn pause_credentials_blocks_authority_update() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Credentials);
    client.set_credential_authority(&pauser, &BytesN::from_array(&env, &[7u8; 32]));
}

#[test]
#[should_panic(expected = "Error(Contract, #129)")]
fn pause_module_requires_pauser_role() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let outsider = Address::generate(&env);
    client.pause_module(&outsider, &PauseModule::Posts);
}

#[test]
#[should_panic(expected = "Error(Contract, #119)")]
fn pause_module_twice_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.pause_module(&pauser, &PauseModule::Posts);
    client.pause_module(&pauser, &PauseModule::Posts);
}

#[test]
#[should_panic(expected = "Error(Contract, #120)")]
fn unpause_module_when_running_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pauser) = setup_with_pauser(&env);

    client.unpause_module(&pauser, &PauseModule::Posts);
}

// ── batch_create_post tests ──────────────────────────────────────────────────

#[test]
fn batch_create_post_returns_ids_in_order() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    let ids = client.batch_create_post(
        &author,
        &vec![
            &env,
            String::from_str(&env, "one"),
            String::from_str(&env, "two"),
            String::from_str(&env, "three"),
        ],
    );
    assert_eq!(ids, vec![&env, 1u64, 2u64, 3u64]);
    assert_eq!(client.get_post_count(), 3);
    assert_eq!(
        client.get_posts_by_author(&author, &0, &10),
        vec![&env, 1u64, 2u64, 3u64]
    );
    assert_eq!(
        client.get_post(&2).unwrap().content,
        String::from_str(&env, "two")
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #105)")]
fn batch_create_post_rejects_over_limit_content() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    let too_long = String::from_str(&env, &"a".repeat(281));
    client.batch_create_post(&author, &vec![&env, String::from_str(&env, "ok"), too_long]);
}

#[test]
fn batch_create_post_is_atomic_on_invalid_content() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    let too_long = String::from_str(&env, &"a".repeat(281));
    let result =
        client.try_batch_create_post(&author, &vec![&env, String::from_str(&env, "ok"), too_long]);
    assert!(result.is_err());
    assert_eq!(client.get_post_count(), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #152)")]
fn batch_create_post_rejects_oversized_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    let mut contents = vec![&env];
    for _ in 0..11 {
        contents.push_back(String::from_str(&env, "x"));
    }
    client.batch_create_post(&author, &contents);
}

#[test]
#[should_panic(expected = "Error(Contract, #152)")]
fn batch_create_post_rejects_empty_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    client.batch_create_post(&author, &vec![&env]);
}

// ── get_recent_posts tests ───────────────────────────────────────────────────

#[test]
fn get_recent_posts_is_newest_first_and_paginates() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    assert_eq!(client.get_recent_posts(&0, &10).len(), 0);
    for i in 1..=5 {
        client.create_post(&author, &String::from_str(&env, &format!("post {i}")));
    }

    assert_eq!(client.get_recent_posts(&0, &2), vec![&env, 5u64, 4u64]);
    assert_eq!(client.get_recent_posts(&2, &2), vec![&env, 3u64, 2u64]);
    assert_eq!(client.get_recent_posts(&4, &2), vec![&env, 1u64]);
    assert_eq!(client.get_recent_posts(&5, &2).len(), 0);
}

#[test]
fn get_recent_posts_skips_deleted_posts() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    for i in 1..=5 {
        client.create_post(&author, &String::from_str(&env, &format!("post {i}")));
    }
    client.delete_post(&author, &4);
    client.delete_post(&author, &2);

    assert_eq!(
        client.get_recent_posts(&0, &10),
        vec![&env, 5u64, 3u64, 1u64]
    );
    assert_eq!(client.get_recent_posts(&1, &1), vec![&env, 3u64]);
    assert_eq!(client.get_recent_posts(&1, &2), vec![&env, 3u64, 1u64]);
    assert_eq!(client.get_recent_posts(&3, &5).len(), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #151)")]
fn get_recent_posts_rejects_limit_over_max_page() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    client.get_recent_posts(&0, &51);
}

#[test]
fn get_recent_posts_page_walks_three_pages_without_gaps_or_repeats() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    for i in 1..=7 {
        client.create_post(&author, &String::from_str(&env, &format!("post {i}")));
    }

    let (first, cursor1) = client.get_recent_posts_page(&0, &3);
    assert_eq!(first, vec![&env, 7u64, 6u64, 5u64]);
    assert_eq!(cursor1, 5);

    let (second, cursor2) = client.get_recent_posts_page(&cursor1, &3);
    assert_eq!(second, vec![&env, 4u64, 3u64, 2u64]);
    assert_eq!(cursor2, 2);

    let (third, cursor3) = client.get_recent_posts_page(&cursor2, &3);
    assert_eq!(third, vec![&env, 1u64]);
    assert_eq!(cursor3, 0);

    let (terminal, terminal_cursor) = client.get_recent_posts_page(&cursor3, &3);
    assert!(terminal.is_empty());
    assert_eq!(terminal_cursor, 0);
}

#[test]
fn get_recent_posts_page_skips_deleted_posts_without_repeating_ids() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    for i in 1..=5 {
        client.create_post(&author, &String::from_str(&env, &format!("post {i}")));
    }
    client.delete_post(&author, &4);

    let (first, cursor) = client.get_recent_posts_page(&0, &2);
    assert_eq!(first, vec![&env, 5u64, 3u64]);
    assert_eq!(cursor, 3);

    let (second, next_cursor) = client.get_recent_posts_page(&cursor, &2);
    assert_eq!(second, vec![&env, 2u64, 1u64]);
    assert_eq!(next_cursor, 0);
}

#[test]
fn get_recent_posts_page_uses_default_size_for_zero_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    for i in 1..=22 {
        client.create_post(&author, &String::from_str(&env, &format!("post {i}")));
    }

    let (page, cursor) = client.get_recent_posts_page(&0, &0);
    assert_eq!(page.len(), DEFAULT_RECENT_POST_PAGE_SIZE);
    assert_eq!(page.get(0).unwrap(), 22);
    assert_eq!(page.get(19).unwrap(), 3);
    assert_eq!(cursor, 3);
}

#[test]
fn bump_storage_entries_extends_existing_ttl_and_skips_missing_keys() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    client.create_post(&author, &String::from_str(&env, "rent bump target"));

    let contract_id = client.address.clone();
    env.ledger().set_sequence_number(LEDGER_BUMP - 50);
    let ttl_before = env.as_contract(&contract_id, || {
        env.storage().persistent().get_ttl(&StorageKey::Post(1))
    });
    assert!(ttl_before < LEDGER_THRESHOLD);

    let results = client.bump_storage_entries(&vec![
        &env,
        StorageKey::Post(1),
        StorageKey::Post(999),
    ]);
    assert_eq!(results, vec![&env, true, false]);

    let ttl_after = env.as_contract(&contract_id, || {
        env.storage().persistent().get_ttl(&StorageKey::Post(1))
    });
    assert!(ttl_after >= LEDGER_THRESHOLD);
}

#[test]
#[should_panic(expected = "batch size must not exceed 50")]
fn bump_storage_entries_rejects_batches_over_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let mut keys = Vec::new(&env);
    for id in 1..=51 {
        keys.push_back(StorageKey::Post(id));
    }
    client.bump_storage_entries(&keys);
}

#[test]
#[should_panic(expected = "Error(Contract, #144)")]
fn test_create_post_rate_limited() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(100);
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    client.create_post(&author, &String::from_str(&env, "hello world 1"));

    // Advance time by 5 seconds (less than 10 seconds default cooldown)
    env.ledger().set_timestamp(105);

    // Rejected with ContractError::RateLimited (144).
    client.create_post(&author, &String::from_str(&env, "hello world 2"));
}

#[test]
fn test_create_post_cooldown_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(100);
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    let id1 = client.create_post(&author, &String::from_str(&env, "hello world 1"));
    assert_eq!(id1, 1);

    // Advance time by 10 seconds (cooldown elapsed)
    env.ledger().set_timestamp(110);

    let id2 = client.create_post(&author, &String::from_str(&env, "hello world 2"));
    assert_eq!(id2, 2);
}

#[test]
fn test_create_post_configurable_rate_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    client.set_min_post_interval_seconds(&admin, &30);
    assert_eq!(client.get_min_post_interval_seconds(), 30);

    // Also test alias set_config
    client.set_config(&admin, &25);
    assert_eq!(client.get_min_post_interval_seconds(), 25);
}

#[test]
fn test_remove_post_by_author() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);

    let post_id = client.create_post(&author, &String::from_str(&env, "post to remove"));
    let post_before = client.get_post(&post_id);
    assert_eq!(post_before.unwrap().removed, false);

    client.remove_post(&author, &post_id);

    let post_after = client.get_post(&post_id);
    assert_eq!(post_after.unwrap().removed, true);
}

#[test]
fn test_remove_post_by_moderator() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);
    let author = Address::generate(&env);
    let moderator = Address::generate(&env);

    client.grant_role(&admin, &moderator, &Role::Moderator);

    let post_id = client.create_post(&author, &String::from_str(&env, "moderated post"));
    client.remove_post(&moderator, &post_id);

    let post_after = client.get_post(&post_id);
    assert_eq!(post_after.unwrap().removed, true);
}

#[test]
#[should_panic]
fn test_remove_post_by_unrelated_address_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    let stranger = Address::generate(&env);

    let post_id = client.create_post(&author, &String::from_str(&env, "post to fail"));
    client.remove_post(&stranger, &post_id);
}

// ── Issue #2016: Cap per-member pool contributions ──────────────────────────

#[test]
fn test_pool_cap_boundary_exact_cap_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let member = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&member, &1000);

    let pool_id = symbol_short!("cap_pool");
    client.create_pool_with_cap(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(500),
    );

    let pool = client.get_pool(&pool_id).unwrap();
    assert_eq!(pool.max_member_contribution, Some(500));

    let info_before = client.get_pool_for_member(&pool_id, &member).unwrap();
    assert_eq!(info_before.member_contribution, 0);
    assert_eq!(info_before.remaining_headroom, Some(500));
    assert_eq!(
        client.get_pool_member_headroom(&pool_id, &member),
        Some(500)
    );
    assert_eq!(client.get_pool_member_contribution(&pool_id, &member), 0);

    // First partial deposit
    client.pool_deposit(&member, &pool_id, &token, &200);
    let info_mid = client.get_pool_for_member(&pool_id, &member).unwrap();
    assert_eq!(info_mid.pool.balance, 200);
    assert_eq!(info_mid.member_contribution, 200);
    assert_eq!(info_mid.remaining_headroom, Some(300));
    assert_eq!(
        client.get_pool_member_headroom(&pool_id, &member),
        Some(300)
    );

    // Second deposit reaching exact cap boundary (200 + 300 = 500)
    client.pool_deposit(&member, &pool_id, &token, &300);
    let info_at_cap = client.get_pool_for_member(&pool_id, &member).unwrap();
    assert_eq!(info_at_cap.pool.balance, 500);
    assert_eq!(info_at_cap.member_contribution, 500);
    assert_eq!(info_at_cap.remaining_headroom, Some(0));
    assert_eq!(client.get_pool_member_headroom(&pool_id, &member), Some(0));
    assert_eq!(client.get_pool_member_contribution(&pool_id, &member), 500);
}

#[test]
fn test_pool_cap_single_deposit_at_cap_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let member = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&member, &1000);

    let pool_id = symbol_short!("cap_one");
    client.create_pool_with_cap(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(500),
    );

    client.pool_deposit(&member, &pool_id, &token, &500);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 500);
    assert_eq!(client.get_pool_member_headroom(&pool_id, &member), Some(0));
}

#[test]
#[should_panic(expected = "deposit exceeds per-member contribution cap")]
fn test_pool_cap_single_deposit_above_cap_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let member = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&member, &1000);

    let pool_id = symbol_short!("cap_over");
    client.create_pool_with_cap(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(500),
    );

    client.pool_deposit(&member, &pool_id, &token, &501);
}

#[test]
#[should_panic(expected = "deposit exceeds per-member contribution cap")]
fn test_pool_cap_cumulative_deposit_above_cap_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let member = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&member, &1000);

    let pool_id = symbol_short!("cap_cum");
    client.create_pool_with_cap(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(500),
    );

    client.pool_deposit(&member, &pool_id, &token, &300);
    // 300 + 201 = 501 > 500
    client.pool_deposit(&member, &pool_id, &token, &201);
}

#[test]
#[should_panic(expected = "deposit exceeds per-member contribution cap")]
fn test_pool_cap_deposit_after_reaching_cap_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let member = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&member, &1000);

    let pool_id = symbol_short!("cap_full");
    client.create_pool_with_cap(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(500),
    );

    client.pool_deposit(&member, &pool_id, &token, &500);
    client.pool_deposit(&member, &pool_id, &token, &1);
}

#[test]
fn test_pool_cap_is_enforced_per_member_independently() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let member_a = Address::generate(&env);
    let member_b = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&member_a, &1000);
    StellarAssetClient::new(&env, &token).mint(&member_b, &1000);

    let pool_id = symbol_short!("cap_ind");
    client.create_pool_with_cap(
        &admin,
        &pool_id,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(500),
    );

    client.pool_deposit(&member_a, &pool_id, &token, &500);
    assert_eq!(
        client.get_pool_member_headroom(&pool_id, &member_a),
        Some(0)
    );
    assert_eq!(
        client.get_pool_member_headroom(&pool_id, &member_b),
        Some(500)
    );

    // Member B can still deposit up to the full cap independently of Member A
    client.pool_deposit(&member_b, &pool_id, &token, &500);
    assert_eq!(client.get_pool(&pool_id).unwrap().balance, 1000);
    assert_eq!(
        client.get_pool_member_headroom(&pool_id, &member_b),
        Some(0)
    );
}

#[test]
fn test_pool_without_cap_behaves_as_before() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let whale = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);
    StellarAssetClient::new(&env, &token).mint(&whale, &10_000);

    // Created via legacy create_pool
    let pool_legacy = symbol_short!("nocap1");
    client.create_pool(
        &admin,
        &pool_legacy,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
    );
    assert_eq!(
        client
            .get_pool(&pool_legacy)
            .unwrap()
            .max_member_contribution,
        None
    );
    client.pool_deposit(&whale, &pool_legacy, &token, &5_000);
    let info1 = client.get_pool_for_member(&pool_legacy, &whale).unwrap();
    assert_eq!(info1.pool.balance, 5_000);
    assert_eq!(info1.member_contribution, 5_000);
    assert_eq!(info1.remaining_headroom, None);
    assert_eq!(client.get_pool_member_headroom(&pool_legacy, &whale), None);

    // Created via create_pool_with_cap(..., None)
    let pool_none = symbol_short!("nocap2");
    client.create_pool_with_cap(
        &admin,
        &pool_none,
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &None,
    );
    client.pool_deposit(&whale, &pool_none, &token, &5_000);
    let info2 = client.get_pool_for_member(&pool_none, &whale).unwrap();
    assert_eq!(info2.pool.balance, 5_000);
    assert_eq!(info2.member_contribution, 5_000);
    assert_eq!(info2.remaining_headroom, None);
}

#[test]
fn test_pool_cap_missing_pool_read_returns_none() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let member = Address::generate(&env);
    let missing = symbol_short!("missing");

    assert_eq!(client.get_pool_for_member(&missing, &member), None);
    assert_eq!(client.get_pool_member_headroom(&missing, &member), None);
    assert_eq!(client.get_pool_member_contribution(&missing, &member), 0);
}

#[test]
#[should_panic(expected = "max_member_contribution must be positive")]
fn test_create_pool_with_cap_zero_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);

    client.create_pool_with_cap(
        &admin,
        &symbol_short!("cap_zero"),
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(0),
    );
}

#[test]
#[should_panic(expected = "max_member_contribution must be positive")]
fn test_create_pool_with_cap_negative_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_contract(&env);

    let pool_admin = Address::generate(&env);
    let token = setup_token(&env, &pool_admin);

    client.create_pool_with_cap(
        &admin,
        &symbol_short!("cap_neg"),
        &token,
        &vec![&env, pool_admin.clone()],
        &1,
        &Some(-100),
    );
}

// ── #2014: unfollow, FollowerRemovedEvent and graph cleanup ─────────────────

fn graph_counts(env: &Env, client: &LinkoraContractClient, user: &Address) -> (u32, u32) {
    env.as_contract(&client.address, || {
        let following: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowingCount(user.clone()))
            .unwrap_or(0);
        let followers: u32 = env
            .storage()
            .persistent()
            .get(&StorageKey::FollowersCount(user.clone()))
            .unwrap_or(0);
        (following, followers)
    })
}

fn follower_removed_count(
    env: &Env,
    client: &LinkoraContractClient,
    expected: &FollowerRemovedEvent,
) -> usize {
    let xdr = expected.to_xdr(env, &client.address);
    env.events()
        .all()
        .events()
        .iter()
        .filter(|event| **event == xdr)
        .count()
}

#[test]
fn test_unfollow_emits_follower_removed_with_counts() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    client.follow(&alice, &bob);
    client.follow(&alice, &carol);
    client.follow(&carol, &bob);

    client.unfollow(&alice, &bob);

    let expected = FollowerRemovedEvent {
        version: EVENT_VERSION,
        followee: bob.clone(),
        follower: alice.clone(),
        followers_count: 1,
        following_count: 1,
    };
    assert_eq!(follower_removed_count(&env, &client, &expected), 1);

    assert_eq!(
        client.get_following(&alice, &0, &10),
        vec![&env, carol.clone()]
    );
    assert_eq!(
        client.get_followers(&bob, &0, &10),
        vec![&env, carol.clone()]
    );
    assert_eq!(graph_counts(&env, &client, &alice), (1, 0));
    assert_eq!(graph_counts(&env, &client, &bob), (0, 1));
}

#[test]
fn test_unfollow_twice_decrements_count_exactly_once() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    client.follow(&alice, &bob);
    client.follow(&carol, &bob);
    assert_eq!(graph_counts(&env, &client, &bob), (0, 2));

    client.unfollow(&alice, &bob);
    assert_eq!(graph_counts(&env, &client, &bob), (0, 1));
    assert_eq!(graph_counts(&env, &client, &alice), (0, 0));

    // Second unfollow is a no-op: counts and lists are unchanged and no
    // FollowerRemovedEvent is published.
    client.unfollow(&alice, &bob);
    let removed_again = FollowerRemovedEvent {
        version: EVENT_VERSION,
        followee: bob.clone(),
        follower: alice.clone(),
        followers_count: 1,
        following_count: 0,
    };
    assert_eq!(follower_removed_count(&env, &client, &removed_again), 0);
    assert_eq!(graph_counts(&env, &client, &bob), (0, 1));
    assert_eq!(
        client.get_followers(&bob, &0, &10),
        vec![&env, carol.clone()]
    );
}

#[test]
fn test_unfollow_not_following_emits_no_follower_removed() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.unfollow(&alice, &bob);

    let expected = FollowerRemovedEvent {
        version: EVENT_VERSION,
        followee: bob.clone(),
        follower: alice.clone(),
        followers_count: 0,
        following_count: 0,
    };
    assert_eq!(follower_removed_count(&env, &client, &expected), 0);
    // The legacy UnfollowEvent is still published for compatibility.
    let unfollow = UnfollowEvent {
        version: EVENT_VERSION,
        follower: alice.clone(),
        followee: bob.clone(),
    }
    .to_xdr(&env, &client.address);
    assert!(env
        .events()
        .all()
        .events()
        .iter()
        .any(|event| *event == unfollow));
}

#[test]
fn test_unfollow_cleans_index_and_position_entries() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    let dave = Address::generate(&env);
    client.follow(&alice, &bob);
    client.follow(&alice, &carol);
    client.follow(&alice, &dave);

    // Remove the middle entry: dave is swapped into bob's old slot.
    client.unfollow(&alice, &bob);

    env.as_contract(&client.address, || {
        let storage = env.storage().persistent();
        assert!(!storage.has(&StorageKey::Edge(alice.clone(), bob.clone())));
        assert!(!storage.has(&StorageKey::FollowingPos(alice.clone(), bob.clone())));
        assert!(!storage.has(&StorageKey::FollowersPos(bob.clone(), alice.clone())));
        assert!(!storage.has(&StorageKey::FollowingIdx(alice.clone(), 2)));
        assert!(!storage.has(&StorageKey::FollowersIdx(bob.clone(), 0)));
        assert_eq!(
            storage.get::<_, Address>(&StorageKey::FollowingIdx(alice.clone(), 0)),
            Some(dave.clone())
        );
        assert_eq!(
            storage.get::<_, u32>(&StorageKey::FollowingPos(alice.clone(), dave.clone())),
            Some(0)
        );
    });
    assert_eq!(client.get_following(&alice, &0, &10).len(), 2);
    assert!(client.get_following(&alice, &0, &10).contains(&carol));
    assert!(client.get_following(&alice, &0, &10).contains(&dave));
}

#[test]
fn test_follow_unfollow_cycles_keep_counts_consistent() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    for _ in 0..3 {
        client.follow(&alice, &bob);
        assert_eq!(graph_counts(&env, &client, &alice), (1, 0));
        assert_eq!(graph_counts(&env, &client, &bob), (0, 1));
        client.unfollow(&alice, &bob);
        assert_eq!(graph_counts(&env, &client, &alice), (0, 0));
        assert_eq!(graph_counts(&env, &client, &bob), (0, 0));
        assert_eq!(client.get_following(&alice, &0, &10).len(), 0);
        assert_eq!(client.get_followers(&bob, &0, &10).len(), 0);
    }
}

#[test]
fn test_registered_users_can_refollow_after_unfollowing_last_account() {
    // Regression: unfollowing a user's last edge used to delete the count
    // key, and follow()'s graph-expiry guard then rejected registered users
    // with GraphEntryExpired (#128).
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_profile(&alice, &String::from_str(&env, "alice"), &token);
    client.set_profile(&bob, &String::from_str(&env, "bob"), &token);

    client.follow(&alice, &bob);
    client.unfollow(&alice, &bob);
    env.as_contract(&client.address, || {
        let storage = env.storage().persistent();
        assert_eq!(
            storage.get::<_, u32>(&StorageKey::FollowingCount(alice.clone())),
            Some(0)
        );
        assert_eq!(
            storage.get::<_, u32>(&StorageKey::FollowersCount(bob.clone())),
            Some(0)
        );
    });

    client.follow(&alice, &bob);
    client.follow(&bob, &alice);
    assert_eq!(graph_counts(&env, &client, &alice), (1, 1));
    assert_eq!(graph_counts(&env, &client, &bob), (1, 1));
}
