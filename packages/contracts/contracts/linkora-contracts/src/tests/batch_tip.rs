//! `batch_tip`: several recipients settled in one transaction (issue #2010).

use super::super::test::*;
use crate::{BatchTipEvent, BatchTipSummaryEvent, PauseModule, TipPayout, EVENT_VERSION};
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, Event as _, Vec,
};

struct World<'a> {
    client: crate::LinkoraContractClient<'a>,
    admin: Address,
    treasury: Address,
    tipper: Address,
    token: Address,
    recipients: [Address; 3],
}

fn world(env: &Env) -> World<'_> {
    let (client, admin, treasury) = setup_contract(env);
    let tipper = Address::generate(env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    StellarAssetClient::new(env, &token).mint(&tipper, &10_000);
    let recipients = [
        Address::generate(env),
        Address::generate(env),
        Address::generate(env),
    ];
    World {
        client,
        admin,
        treasury,
        tipper,
        token,
        recipients,
    }
}

fn payouts(env: &Env, w: &World, amounts: [i128; 3]) -> Vec<TipPayout> {
    let mut out = Vec::new(env);
    for (recipient, amount) in w.recipients.iter().zip(amounts) {
        out.push_back(TipPayout {
            recipient: recipient.clone(),
            amount,
        });
    }
    out
}

#[test]
fn batch_of_three_settles_exactly_in_one_call() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let tk = TokenClient::new(&env, &w.token);

    let paid = w.client.batch_tip(
        &w.tipper,
        &w.token,
        &600,
        &payouts(&env, &w, [100, 200, 300]),
    );

    assert_eq!(paid, 3);
    assert_eq!(tk.balance(&w.recipients[0]), 100);
    assert_eq!(tk.balance(&w.recipients[1]), 200);
    assert_eq!(tk.balance(&w.recipients[2]), 300);
    assert_eq!(tk.balance(&w.tipper), 10_000 - 600);
    assert_eq!(tk.balance(&w.treasury), 0);
}

#[test]
fn each_recipient_emits_a_tip_event_and_one_summary_follows() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let amounts = [100, 200, 300];

    w.client
        .batch_tip(&w.tipper, &w.token, &600, &payouts(&env, &w, amounts));

    let events = env.events().all();
    let emitted = events.events();
    for (recipient, amount) in w.recipients.iter().zip(amounts) {
        let expected = BatchTipEvent {
            version: EVENT_VERSION,
            tipper: w.tipper.clone(),
            recipient: recipient.clone(),
            token: w.token.clone(),
            amount,
            fee: 0,
        }
        .to_xdr(&env, &w.client.address);
        assert!(
            emitted.iter().any(|e| *e == expected),
            "missing tip event for {amount}"
        );
    }
    let summary = BatchTipSummaryEvent {
        version: EVENT_VERSION,
        tipper: w.tipper.clone(),
        token: w.token.clone(),
        count: 3,
        total: 600,
        fee: 0,
    }
    .to_xdr(&env, &w.client.address);
    assert!(emitted.iter().any(|e| *e == summary));
}

#[test]
fn protocol_fee_is_split_per_recipient_and_sent_to_treasury_once() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    w.client.set_fee(&w.admin, &250); // 2.5%
    let tk = TokenClient::new(&env, &w.token);

    w.client.batch_tip(
        &w.tipper,
        &w.token,
        &1_000,
        &payouts(&env, &w, [200, 400, 400]),
    );

    // 2.5% of 200 = 5, of 400 = 10.
    assert_eq!(tk.balance(&w.recipients[0]), 195);
    assert_eq!(tk.balance(&w.recipients[1]), 390);
    assert_eq!(tk.balance(&w.recipients[2]), 390);
    assert_eq!(tk.balance(&w.treasury), 25);
    assert_eq!(tk.balance(&w.tipper), 10_000 - 1_000);
}

#[test]
fn sum_below_deposit_is_rejected_and_nothing_moves() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let tk = TokenClient::new(&env, &w.token);

    let res = w.client.try_batch_tip(
        &w.tipper,
        &w.token,
        &601,
        &payouts(&env, &w, [100, 200, 300]),
    );

    assert_eq!(
        res,
        Err(Ok(crate::ContractError::BatchTotalMismatch.into()))
    );
    assert_eq!(tk.balance(&w.tipper), 10_000);
    for r in &w.recipients {
        assert_eq!(tk.balance(r), 0);
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #212)")]
fn sum_above_deposit_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    w.client.batch_tip(
        &w.tipper,
        &w.token,
        &599,
        &payouts(&env, &w, [100, 200, 300]),
    );
}

#[test]
fn one_invalid_entry_rejects_the_whole_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let tk = TokenClient::new(&env, &w.token);

    // Amounts sum to the deposit, but the middle entry is not a valid tip.
    let res = w
        .client
        .try_batch_tip(&w.tipper, &w.token, &400, &payouts(&env, &w, [100, 0, 300]));

    assert_eq!(res, Err(Ok(crate::ContractError::InvalidAmount.into())));
    assert_eq!(tk.balance(&w.tipper), 10_000);
    assert_eq!(tk.balance(&w.recipients[0]), 0);
}

#[test]
fn blocked_recipient_rejects_the_whole_batch() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    w.client.block_user(&w.recipients[2], &w.tipper, &None);
    let tk = TokenClient::new(&env, &w.token);

    let res = w.client.try_batch_tip(
        &w.tipper,
        &w.token,
        &600,
        &payouts(&env, &w, [100, 200, 300]),
    );

    assert_eq!(res, Err(Ok(crate::ContractError::Blocked.into())));
    assert_eq!(tk.balance(&w.tipper), 10_000);
    assert_eq!(tk.balance(&w.recipients[0]), 0);
}

#[test]
fn empty_and_oversized_batches_are_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);

    let empty: Vec<TipPayout> = vec![&env];
    assert_eq!(
        w.client.try_batch_tip(&w.tipper, &w.token, &1, &empty),
        Err(Ok(crate::ContractError::InvalidBatchSize.into()))
    );

    let mut big = Vec::new(&env);
    for _ in 0..11 {
        big.push_back(TipPayout {
            recipient: Address::generate(&env),
            amount: 1,
        });
    }
    assert_eq!(
        w.client.try_batch_tip(&w.tipper, &w.token, &11, &big),
        Err(Ok(crate::ContractError::InvalidBatchSize.into()))
    );
}

#[test]
fn paused_tips_module_blocks_batch_tips() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    w.client.pause_module(&w.admin, &PauseModule::Tips);

    assert!(w
        .client
        .try_batch_tip(
            &w.tipper,
            &w.token,
            &600,
            &payouts(&env, &w, [100, 200, 300])
        )
        .is_err());
}
