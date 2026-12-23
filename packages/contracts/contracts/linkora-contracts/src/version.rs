// Issue #2011: readable contract version metadata.
//
// Clients need a way to tell which build of the contract they are talking to
// and, more importantly, whether the storage layout changed under them after
// an upgrade. Both values are compile-time constants baked into the Wasm, so
// reading them costs no storage access and works before `initialize`.

use soroban_sdk::{contracttype, Env, String};

/// Semantic version of this crate, taken from `version` in its `Cargo.toml`.
///
/// Cargo sets `CARGO_PKG_VERSION*` for every build, so bumping the package
/// version is the only step needed to change what `get_contract_version`
/// reports. There is no second copy to keep in sync.
pub const CONTRACT_SEMVER: &str = env!("CARGO_PKG_VERSION");
pub const CONTRACT_VERSION_MAJOR: u32 = parse_u32(env!("CARGO_PKG_VERSION_MAJOR"));
pub const CONTRACT_VERSION_MINOR: u32 = parse_u32(env!("CARGO_PKG_VERSION_MINOR"));
pub const CONTRACT_VERSION_PATCH: u32 = parse_u32(env!("CARGO_PKG_VERSION_PATCH"));

/// Revision of the on-chain storage layout this build reads and writes.
///
/// Bump this by one in the same PR as any change that alters how existing
/// storage is encoded or keyed: a new or reordered field in a stored
/// `#[contracttype]`, a renamed or removed `StorageKey` variant or instance
/// key, or a changed value type. Purely additive keys that old code never
/// reads do not need a bump. See "Contract version and storage layout
/// revision" in CONTRIBUTING.md.
pub const STORAGE_LAYOUT_REVISION: u32 = 1;

/// Version metadata returned by `get_contract_version`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContractVersion {
    /// Full semantic version string from Cargo metadata, e.g. `"0.2.0"`.
    pub semver: String,
    /// Major component of `semver`.
    pub major: u32,
    /// Minor component of `semver`.
    pub minor: u32,
    /// Patch component of `semver`.
    pub patch: u32,
    /// Storage layout revision. A change means persisted data written by a
    /// build with a different revision may not decode the same way.
    pub layout_revision: u32,
}

impl ContractVersion {
    pub fn current(env: &Env) -> Self {
        ContractVersion {
            semver: String::from_str(env, CONTRACT_SEMVER),
            major: CONTRACT_VERSION_MAJOR,
            minor: CONTRACT_VERSION_MINOR,
            patch: CONTRACT_VERSION_PATCH,
            layout_revision: STORAGE_LAYOUT_REVISION,
        }
    }
}

/// Parse a decimal `u32` at compile time. Cargo guarantees the
/// `CARGO_PKG_VERSION_{MAJOR,MINOR,PATCH}` values are plain digits; anything
/// else (or an overflow) fails the build instead of reporting a wrong number.
pub(crate) const fn parse_u32(s: &str) -> u32 {
    let bytes = s.as_bytes();
    assert!(!bytes.is_empty(), "empty version component");
    let mut value: u32 = 0;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        assert!(b.is_ascii_digit(), "non-digit in version component");
        value = match value.checked_mul(10) {
            Some(v) => match v.checked_add((b - b'0') as u32) {
                Some(v) => v,
                None => panic!("version component overflows u32"),
            },
            None => panic!("version component overflows u32"),
        };
        i += 1;
    }
    value
}
