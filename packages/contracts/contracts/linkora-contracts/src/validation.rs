#![allow(dead_code)]

use soroban_sdk::{Address, BytesN, Env, String, Vec};

use crate::errors::ContractError;
use crate::{GovParameter, ReportStatus};

pub const MAX_NAME_LEN: u32 = 32;
pub const MIN_NAME_LEN: u32 = 3;
pub const MAX_BIO_LEN: u32 = 500;
pub const MAX_CONTENT_LEN: u32 = 280;
pub const MAX_PROTOCOL_AMOUNT: i128 = 1_000_000_000_000_000_000_000_000_000_000_000_000;
pub const MAX_FEE_BPS: u32 = 10_000;
pub const MAX_QUORUM: u32 = 100;
pub const MAX_POOL_ADMINS: u32 = 10;
/// Seven days at the protocol's five-second ledger cadence.
pub const MAX_GOV_TIME_LOCK_LEDGERS: u32 = 120_960;
const ZERO_ACCOUNT_ADDRESS: &str = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const ZERO_CONTRACT_ADDRESS: &str = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";

// Reserved usernames that cannot be claimed
const RESERVED_WORDS: &[&str] = &[
    "admin",
    "system",
    "moderator",
    "bot",
    "root",
    "support",
    "help",
    "feedback",
    "contact",
    "info",
    "status",
    "health",
    "api",
    "app",
    "web",
    "mobile",
    "linkora",
];

/// Abort the invocation with a typed [`ContractError`] when `$cond` is false.
///
/// Every guard in the contract goes through this macro (or a direct
/// `env.panic_with_error(..)` call), so callers always receive a stable
/// numeric `Error(Contract, #code)` instead of a free-form panic string.
/// The code table lives in `errors.rs` and `docs/CONTRACT_API.md`.
#[macro_export]
macro_rules! require_with_error {
    ($env:expr, $cond:expr, $err:expr) => {{
        if !($cond) {
            $env.panic_with_error($err);
        }
    }};
}

fn is_zero_address(env: &Env, address: &Address) -> bool {
    let zero_account = Address::from_str(env, ZERO_ACCOUNT_ADDRESS);
    let zero_contract = Address::from_str(env, ZERO_CONTRACT_ADDRESS);
    address == &zero_account || address == &zero_contract
}

/// Rejects the all-zero account/contract address with [`ContractError::ZeroAddress`].
pub fn validate_non_default_address(env: &Env, address: &Address) {
    require_with_error!(
        env,
        !is_zero_address(env, address),
        ContractError::ZeroAddress
    );
}

/// Rejects an empty list ([`ContractError::EmptyList`]) or one containing the
/// zero address ([`ContractError::ZeroAddress`]).
pub fn validate_address_list(env: &Env, addresses: &Vec<Address>) {
    require_with_error!(env, !addresses.is_empty(), ContractError::EmptyList);
    for address in addresses.iter() {
        require_with_error!(
            env,
            !is_zero_address(env, &address),
            ContractError::ZeroAddress
        );
    }
}

pub fn validate_pool_admin_count(env: &Env, admins: &Vec<Address>) {
    require_with_error!(
        env,
        admins.len() <= MAX_POOL_ADMINS,
        ContractError::TooManyPoolAdmins
    );
}

/// Ensures no duplicate addresses appear in the list. Duplicate signers could
/// let a subset of admins exceed the M-of-N threshold weight.
pub fn validate_unique_signers(env: &Env, addresses: &Vec<Address>) {
    require_with_error!(env, !addresses.is_empty(), ContractError::EmptyList);
    for i in 0..addresses.len() {
        for j in (i + 1)..addresses.len() {
            require_with_error!(
                env,
                addresses.get_unchecked(i) != addresses.get_unchecked(j),
                ContractError::DuplicateSigner
            );
        }
    }
}

fn validate_string_max_len(env: &Env, value: &String, max: u32, err: ContractError) {
    require_with_error!(env, value.len() <= max, err);
}

/// Validates a username against the contract's naming rules.
///
/// A valid username must:
/// - Be at least `MIN_NAME_LEN` (3) characters long
/// - Be at most `MAX_NAME_LEN` (32) characters long
/// - Start with a letter (a–z, A–Z)
/// - Contain only alphanumeric characters (a–z, A–Z, 0–9) and underscores (`_`)
/// - Not be a reserved word (e.g., "admin", "system", "moderator")
///
/// # Panics
///
/// Panics with a descriptive error message on the first violated rule.
pub fn validate_username(env: &Env, username: &String) {
    // Check minimum length
    require_with_error!(
        env,
        username.len() >= MIN_NAME_LEN,
        ContractError::UsernameTooShort
    );

    // Check maximum length
    validate_string_max_len(env, username, MAX_NAME_LEN, ContractError::UsernameTooLong);

    // Check that first character is a letter
    let username_bytes = username.to_bytes();
    if let Some(first_byte) = username_bytes.first() {
        require_with_error!(
            env,
            first_byte.is_ascii_alphabetic(),
            ContractError::InvalidUsernameFormat
        );
    }

    // Check for alphanumeric and underscore only
    for byte in username_bytes.iter() {
        let is_valid = byte.is_ascii_lowercase()
            || byte.is_ascii_uppercase()
            || byte.is_ascii_digit()
            || byte == b'_';

        require_with_error!(env, is_valid, ContractError::InvalidUsernameFormat);
    }

    // Check for reserved words (case-insensitive). Usernames are ASCII-only
    // (enforced above), so a byte-wise ASCII lowercase is sufficient here.
    let mut lower = [0u8; MAX_NAME_LEN as usize];
    let len = username_bytes.len() as usize;
    username_bytes.copy_into_slice(&mut lower[..len]);
    for b in lower[..len].iter_mut() {
        b.make_ascii_lowercase();
    }
    for reserved in RESERVED_WORDS.iter() {
        require_with_error!(
            env,
            &lower[..len] != reserved.as_bytes(),
            ContractError::UsernameReserved
        );
    }
}

pub fn validate_content(env: &Env, content: &String) {
    require_with_error!(env, !content.is_empty(), ContractError::ContentEmpty);
    validate_string_max_len(env, content, MAX_CONTENT_LEN, ContractError::ContentTooLong);
}

pub fn validate_bio(env: &Env, bio: &String) {
    require_with_error!(env, !bio.is_empty(), ContractError::ContentEmpty);
    validate_string_max_len(env, bio, MAX_BIO_LEN, ContractError::ContentTooLong);
}

/// Rejects amounts that are not in `1..=MAX_PROTOCOL_AMOUNT` with
/// [`ContractError::InvalidAmount`].
pub fn validate_amount(env: &Env, amount: i128) {
    require_with_error!(
        env,
        amount > 0 && amount <= MAX_PROTOCOL_AMOUNT,
        ContractError::InvalidAmount
    );
}

/// Rejects `value` outside `min..=max` with the caller-chosen `err`.
pub fn validate_u32_range(env: &Env, value: u32, min: u32, max: u32, err: ContractError) {
    require_with_error!(env, value >= min && value <= max, err);
}

pub fn validate_quorum_floor(env: &Env, floor: u32, initial_quorum: u32) {
    require_with_error!(env, floor >= 1, ContractError::InvalidQuorumFloor);
    require_with_error!(
        env,
        floor <= initial_quorum,
        ContractError::InvalidQuorumFloor
    );
}

pub fn validate_protocol_fee(env: &Env, fee_bps: u32) {
    validate_u32_range(env, fee_bps, 0, MAX_FEE_BPS, ContractError::InvalidBps);
}

/// Exhaustiveness guard for `GovParameter` variants.
///
/// This is a compile-time check: if a new variant is added to `GovParameter`,
/// the match will become non-exhaustive and fail to compile, forcing the
/// developer to handle it. No runtime validation is performed here — actual
/// value validation happens in `gov_propose` via `validate_u32_range`.
pub fn validate_gov_parameter(env: &Env, parameter: &GovParameter) {
    match parameter {
        GovParameter::FeeBps
        | GovParameter::Treasury
        | GovParameter::TipCooldownWindow
        | GovParameter::GovQuorum
        | GovParameter::GovTimeLock
        | GovParameter::GovVoteWindow
        | GovParameter::ModerationSlashBps => {}
    }
    let _ = env;
}

/// Reject the obviously-invalid all-zero signature before it ever reaches the
/// crypto host function, so a missing/uninitialized signature fails with a
/// descriptive message rather than an opaque crypto error.
pub fn validate_signature(env: &Env, signature: &BytesN<64>) {
    let zero = BytesN::from_array(env, &[0u8; 64]);
    require_with_error!(
        env,
        signature != &zero && signature.to_array().len() == 64,
        ContractError::InvalidSignature
    );
}

pub fn validate_pubkey_32(env: &Env, pubkey: &BytesN<32>) {
    let zero = BytesN::from_array(env, &[0u8; 32]);
    require_with_error!(
        env,
        pubkey != &zero && pubkey.to_array().len() == 32,
        ContractError::InvalidPublicKey
    );
}

pub fn validate_report_verdict(env: &Env, verdict: &ReportStatus) {
    require_with_error!(
        env,
        !matches!(verdict, ReportStatus::Pending),
        ContractError::InvalidVerdict
    );
}

/// Rejects a report where the reporter is also the post author, preventing
/// self-reporting from being used to bury one's own content.
pub fn validate_reporter_can_report(env: &Env, reporter: &Address, author: &Address) {
    require_with_error!(
        env,
        reporter != author,
        ContractError::SelfInteractionNotAllowed
    );
}
