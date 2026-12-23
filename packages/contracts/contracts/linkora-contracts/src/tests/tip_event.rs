use super::super::test::*;
use crate::{TipEvent, EVENT_VERSION};
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    token::StellarAssetClient,
    Address, Env, Event as _, String,
};

#[test]
fn tip_emits_event_with_every_payload_field() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let author = Address::generate(&env);
    let tipper = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    StellarAssetClient::new(&env, &token).mint(&tipper, &1_000);
    let post_id = client.create_post(&author, &String::from_str(&env, "tip target"));

    client.tip(&tipper, &post_id, &token, &1_000);

    let expected = TipEvent {
        version: EVENT_VERSION,
        tipper,
        post_id,
        amount: 1_000,
        fee: 0,
    }
    .to_xdr(&env, &client.address);
    assert!(env.events().all().events().contains(&expected));
}
