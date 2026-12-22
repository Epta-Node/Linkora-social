// Issue #2011: contract version metadata read function.

use super::super::test::*;
use crate::version::{
    parse_u32, CONTRACT_SEMVER, CONTRACT_VERSION_MAJOR, CONTRACT_VERSION_MINOR,
    CONTRACT_VERSION_PATCH,
};
use crate::{ContractVersion, LinkoraContract, LinkoraContractClient, STORAGE_LAYOUT_REVISION};
use soroban_sdk::{Env, String};

/// The `version = "..."` value of this crate's `[package]` table, read from
/// the manifest itself so the test fails if the reported version ever stops
/// coming from Cargo metadata.
fn manifest_version() -> &'static str {
    let manifest = include_str!("../../Cargo.toml");
    let mut in_package = false;
    for line in manifest.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_package = line == "[package]";
            continue;
        }
        if in_package {
            if let Some(rest) = line.strip_prefix("version") {
                let value = rest.trim_start().strip_prefix('=').unwrap().trim();
                return value.trim_matches('"');
            }
        }
    }
    panic!("no [package] version in Cargo.toml");
}

#[test]
fn test_get_contract_version_matches_cargo_manifest() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let version = client.get_contract_version();

    assert_eq!(version.semver, String::from_str(&env, manifest_version()));
    assert_eq!(
        version.semver,
        String::from_str(&env, env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(CONTRACT_SEMVER, manifest_version());
}

#[test]
fn test_get_contract_version_components_match_semver() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let version = client.get_contract_version();
    let mut parts = manifest_version().split('.');
    let major: u32 = parts.next().unwrap().parse().unwrap();
    let minor: u32 = parts.next().unwrap().parse().unwrap();
    let patch: u32 = parts
        .next()
        .unwrap()
        .split(['-', '+'])
        .next()
        .unwrap()
        .parse()
        .unwrap();

    assert_eq!(version.major, major);
    assert_eq!(version.minor, minor);
    assert_eq!(version.patch, patch);
    assert_eq!(
        (version.major, version.minor, version.patch),
        (
            CONTRACT_VERSION_MAJOR,
            CONTRACT_VERSION_MINOR,
            CONTRACT_VERSION_PATCH
        )
    );
}

#[test]
fn test_get_contract_version_reports_layout_revision() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);

    let version = client.get_contract_version();

    assert_eq!(version.layout_revision, STORAGE_LAYOUT_REVISION);
    assert!(version.layout_revision >= 1, "layout revision starts at 1");
}

#[test]
fn test_get_contract_version_works_before_initialize() {
    let env = Env::default();
    let contract_id = env.register(LinkoraContract, ());
    let client = LinkoraContractClient::new(&env, &contract_id);

    // No initialize, no auth: the read must not depend on instance storage.
    let version = client.get_contract_version();

    assert_eq!(version, ContractVersion::current(&env));
    assert!(env.auths().is_empty());
}

#[test]
fn test_get_contract_version_is_independent_of_upgrade_counter() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_contract(&env);
    let before = client.get_contract_version();

    // `ContractState.version` counts upgrades performed on this instance
    // (`upgrade` increments it). Simulate several upgrades having happened and
    // check the build metadata does not follow that counter.
    let key = soroban_sdk::symbol_short!("CT_STATE");
    env.as_contract(&client.address, || {
        let mut state: crate::ContractState = env.storage().instance().get(&key).unwrap();
        assert_eq!(state.version, 1);
        state.version = 7;
        env.storage().instance().set(&key, &state);
    });

    assert_eq!(client.get_contract_version(), before);
}

#[test]
fn test_parse_u32_accepts_cargo_version_components() {
    assert_eq!(parse_u32("0"), 0);
    assert_eq!(parse_u32("2"), 2);
    assert_eq!(parse_u32("10"), 10);
    assert_eq!(parse_u32("4294967295"), u32::MAX);
}

#[test]
#[should_panic(expected = "version component overflows u32")]
fn test_parse_u32_rejects_overflow() {
    parse_u32("4294967296");
}

#[test]
#[should_panic(expected = "non-digit in version component")]
fn test_parse_u32_rejects_non_digit() {
    parse_u32("1a");
}

#[test]
#[should_panic(expected = "empty version component")]
fn test_parse_u32_rejects_empty() {
    parse_u32("");
}
