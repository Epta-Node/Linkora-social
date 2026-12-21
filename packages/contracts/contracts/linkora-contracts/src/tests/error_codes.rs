//! Guards for the stable error-code catalogue (issue #2021).

use crate::{ContractError, RentError};
use alloc::format;
use soroban_sdk::Error;

const CONTRACT_API_DOC: &str = include_str!("../../../../../../docs/CONTRACT_API.md");

#[test]
fn codes_are_unique_ascending_and_contiguous() {
    let all = ContractError::ALL;
    assert_eq!(all.first().map(|e| e.code()), Some(100));
    for pair in all.windows(2) {
        assert_eq!(pair[1].code(), pair[0].code() + 1, "{:?}", pair[1]);
    }
}

#[test]
fn existing_codes_are_unchanged() {
    // Codes already shipped to SDK consumers must never move.
    assert_eq!(ContractError::AlreadyInitialized as u32, 100);
    assert_eq!(ContractError::Blocked as u32, 107);
    assert_eq!(ContractError::PostNotFound as u32, 110);
    assert_eq!(ContractError::InvalidAmount as u32, 125);
    assert_eq!(ContractError::TipCooldownActive as u32, 126);
    assert_eq!(ContractError::UnauthorizedRole as u32, 129);
    assert_eq!(ContractError::MathOverflow as u32, 143);
    assert_eq!(RentError::Expired as u32, 1);
}

#[test]
fn every_code_has_a_message() {
    for err in ContractError::ALL {
        let msg = err.message();
        assert!(!msg.is_empty(), "{err:?} has no message");
        assert_eq!(msg.trim(), msg, "{err:?} message has stray whitespace");
    }
}

#[test]
fn every_code_converts_to_a_contract_error_value() {
    for err in ContractError::ALL {
        let host_err: Error = (*err).into();
        assert_eq!(host_err, Error::from_contract_error(err.code()));
    }
}

#[test]
fn contract_api_doc_lists_every_code_with_its_message() {
    // Table rows are `| code | `Variant` | message | trigger |`; column padding
    // is whatever the formatter chose, so compare trimmed cells.
    let rows: alloc::vec::Vec<alloc::vec::Vec<&str>> = CONTRACT_API_DOC
        .lines()
        .filter(|l| l.starts_with('|'))
        .map(|l| l.split('|').map(str::trim).collect())
        .collect();
    for err in ContractError::ALL {
        let code = format!("{}", err.code());
        let variant = format!("`{:?}`", err);
        let found = rows.iter().any(|cells| {
            cells.len() > 4
                && cells[1] == code
                && cells[2] == variant
                && cells[3] == err.message()
                && !cells[4].is_empty()
        });
        assert!(
            found,
            "docs/CONTRACT_API.md is missing or out of date for {err:?} \
             (expected a row: | {code} | {variant} | {} | <trigger> |)",
            err.message()
        );
    }
}
