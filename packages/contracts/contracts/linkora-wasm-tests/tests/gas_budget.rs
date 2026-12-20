//! Per-function CPU instruction budgets for the core `LinkoraContract`
//! entry points (issue #2023).
//!
//! `measure_core_function_costs` drives the compiled WASM through each core
//! entry point and records the resources the Soroban host meters for that
//! top-level invocation (`env.cost_estimate().resources()`: the same cost
//! model the network charges and RPC simulation reports). It writes a JSON
//! report and fails when any function's CPU instructions exceed the budget
//! recorded in `packages/contracts/gas-budgets.json`.
//!
//! It is `#[ignore]`d so the regular unit-test job stays independent of the
//! budgets; run it through `scripts/measure-contract-costs.sh`, which builds
//! the WASM with the stellar CLI first:
//!
//! ```text
//! LINKORA_WASM=path/to/linkora_contracts.wasm \
//! GAS_REPORT=gas-report.json \
//!   cargo test -p linkora-wasm-tests --test gas_budget -- --ignored --nocapture
//! ```
//!
//! Set `GAS_BUDGET_UPDATE=1` to rewrite the budget file from the current
//! measurements (budget = measured + `headroom_percent`).

use std::{collections::BTreeMap, fs, path::PathBuf};

use serde_json::{json, Value};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::StellarAssetClient,
    vec, Address, Env, IntoVal, String, Symbol, TryFromVal, Val, Vec,
};

/// Headroom applied when budgets are (re)generated.
const DEFAULT_HEADROOM_PERCENT: u64 = 10;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn wasm_path() -> PathBuf {
    std::env::var_os("LINKORA_WASM")
        .map(PathBuf::from)
        .unwrap_or_else(|| manifest_dir().join("../linkora-contracts/linkora_contracts.wasm"))
}

fn budget_path() -> PathBuf {
    std::env::var_os("GAS_BUDGET_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| manifest_dir().join("../../gas-budgets.json"))
}

#[derive(Clone, Copy)]
struct Cost {
    instructions: u64,
    mem_bytes: u64,
    read_entries: u32,
    write_entries: u32,
}

struct Meter {
    env: Env,
    id: Address,
    costs: BTreeMap<&'static str, Cost>,
}

impl Meter {
    fn call<T: TryFromVal<Env, Val>>(&self, func: &str, args: Vec<Val>) -> T {
        self.env
            .invoke_contract(&self.id, &Symbol::new(&self.env, func), args)
    }

    /// Invoke `func` as its own top-level invocation and record its cost.
    fn measure<T: TryFromVal<Env, Val>>(&mut self, func: &'static str, args: Vec<Val>) -> T {
        let out = self.call(func, args);
        let res = self.env.cost_estimate().resources();
        self.costs.insert(
            func,
            Cost {
                instructions: res.instructions as u64,
                mem_bytes: res.mem_bytes as u64,
                read_entries: res.disk_read_entries + res.memory_read_entries,
                write_entries: res.write_entries,
            },
        );
        out
    }
}

/// Run every core entry point once, in an order that gives each a realistic
/// (non-trivial) state to operate on.
fn measure_all() -> BTreeMap<&'static str, Cost> {
    let wasm = fs::read(wasm_path()).unwrap_or_else(|e| {
        panic!(
            "cannot read contract WASM at {}: {e}. Build it first (scripts/measure-contract-costs.sh).",
            wasm_path().display()
        )
    });

    // No snapshot file: this harness only reports costs.
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    // The Linkora WASM is larger than the network's code-size limit (known
    // upstream issue), so lift the test limits; the metering itself is
    // unaffected.
    env.cost_estimate().budget().reset_unlimited();
    env.cost_estimate().disable_resource_limits();
    env.ledger().set_timestamp(1_700_000_000);
    env.ledger().set_sequence_number(1_000);

    let id = env.register(wasm.as_slice(), ());
    let mut m = Meter {
        env: env.clone(),
        id,
        costs: BTreeMap::new(),
    };

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = StellarAssetClient::new(&env, &token);
    for who in [&alice, &bob, &carol] {
        token_admin.mint(who, &1_000_000_000);
    }

    m.measure::<()>(
        "initialize",
        (admin.clone(), treasury.clone(), 250u32).into_val(&env),
    );
    m.measure::<()>(
        "set_profile",
        (
            alice.clone(),
            String::from_str(&env, "alice"),
            token.clone(),
        )
            .into_val(&env),
    );
    m.call::<()>(
        "set_profile",
        (bob.clone(), String::from_str(&env, "bob"), token.clone()).into_val(&env),
    );

    let post_id: u64 = m.measure(
        "create_post",
        (
            alice.clone(),
            String::from_str(&env, "hello linkora, measuring costs"),
        )
            .into_val(&env),
    );
    m.measure::<()>("follow", (bob.clone(), alice.clone()).into_val(&env));
    m.measure::<()>("like_post", (bob.clone(), post_id).into_val(&env));
    m.measure::<()>(
        "tip",
        (bob.clone(), post_id, token.clone(), 10_000i128).into_val(&env),
    );
    m.measure::<Val>("get_post", (post_id,).into_val(&env));
    m.measure::<()>("unfollow", (bob.clone(), alice.clone()).into_val(&env));
    m.measure::<()>(
        "block_user",
        (carol.clone(), bob.clone(), None::<String>).into_val(&env),
    );

    let pool = symbol_short!("core");
    m.measure::<()>(
        "create_pool",
        (
            admin.clone(),
            pool.clone(),
            token.clone(),
            vec![&env, alice.clone(), bob.clone()],
            2u32,
        )
            .into_val(&env),
    );
    m.measure::<()>(
        "pool_deposit",
        (carol.clone(), pool.clone(), token.clone(), 50_000i128).into_val(&env),
    );
    m.measure::<()>(
        "pool_withdraw",
        (
            vec![&env, alice.clone(), bob.clone()],
            pool,
            10_000i128,
            carol.clone(),
            None::<i128>,
            None::<u64>,
        )
            .into_val(&env),
    );
    m.measure::<()>("delete_post", (alice, post_id).into_val(&env));

    m.costs
}

fn read_budgets() -> (u64, BTreeMap<std::string::String, u64>) {
    let path = budget_path();
    let Ok(text) = fs::read_to_string(&path) else {
        return (DEFAULT_HEADROOM_PERCENT, BTreeMap::new());
    };
    let doc: Value = serde_json::from_str(&text)
        .unwrap_or_else(|e| panic!("{} is not valid JSON: {e}", path.display()));
    let headroom = doc["headroom_percent"]
        .as_u64()
        .unwrap_or(DEFAULT_HEADROOM_PERCENT);
    let mut budgets = BTreeMap::new();
    if let Some(funcs) = doc["functions"].as_object() {
        for (name, entry) in funcs {
            let budget = entry["budget_instructions"]
                .as_u64()
                .unwrap_or_else(|| panic!("{name}: missing budget_instructions"));
            budgets.insert(name.clone(), budget);
        }
    }
    (headroom, budgets)
}

fn with_headroom(measured: u64, headroom_percent: u64) -> u64 {
    // Round up to the next 1_000 instructions to keep the file readable.
    let raw = measured + measured * headroom_percent / 100;
    raw.div_ceil(1_000) * 1_000
}

#[test]
#[ignore = "run via scripts/measure-contract-costs.sh"]
fn measure_core_function_costs() {
    let costs = measure_all();
    let (headroom, budgets) = read_budgets();
    let update = std::env::var("GAS_BUDGET_UPDATE").is_ok_and(|v| v == "1");

    let mut report = serde_json::Map::new();
    let mut over = std::vec::Vec::new();
    let mut missing = std::vec::Vec::new();

    println!(
        "\n{:<14} {:>14} {:>14} {:>8} {:>12} {:>6} {:>6}",
        "function", "instructions", "budget", "used", "mem_bytes", "reads", "writes"
    );
    for (name, c) in &costs {
        let budget = budgets.get(*name).copied();
        let status = match budget {
            None => "missing-budget",
            Some(b) if c.instructions > b => "over-budget",
            Some(_) => "ok",
        };
        match status {
            "over-budget" => over.push(*name),
            "missing-budget" => missing.push(*name),
            _ => {}
        }
        let used = budget
            .map(|b| format!("{:.1}%", c.instructions as f64 * 100.0 / b as f64))
            .unwrap_or_else(|| "-".into());
        println!(
            "{:<14} {:>14} {:>14} {:>8} {:>12} {:>6} {:>6}  {}",
            name,
            c.instructions,
            budget.map(|b| b.to_string()).unwrap_or_else(|| "-".into()),
            used,
            c.mem_bytes,
            c.read_entries,
            c.write_entries,
            status
        );
        report.insert(
            (*name).into(),
            json!({
                "instructions": c.instructions,
                "budget_instructions": budget,
                "mem_bytes": c.mem_bytes,
                "read_entries": c.read_entries,
                "write_entries": c.write_entries,
                "status": status,
            }),
        );
    }

    let out = json!({
        "wasm": wasm_path().display().to_string(),
        "wasm_bytes": fs::metadata(wasm_path()).map(|m| m.len()).unwrap_or(0),
        "functions": Value::Object(report),
    });
    if let Ok(path) = std::env::var("GAS_REPORT") {
        fs::write(&path, serde_json::to_string_pretty(&out).unwrap() + "\n")
            .unwrap_or_else(|e| panic!("cannot write {path}: {e}"));
        println!("\nreport written to {path}");
    }

    if update {
        let funcs: serde_json::Map<std::string::String, Value> = costs
            .iter()
            .map(|(name, c)| {
                (
                    (*name).into(),
                    json!({
                        "measured_instructions": c.instructions,
                        "budget_instructions": with_headroom(c.instructions, headroom),
                    }),
                )
            })
            .collect();
        let doc = json!({
            "description": "CPU instruction budgets for core LinkoraContract entry points. Regenerate with scripts/measure-contract-costs.sh --update after an intentional cost change.",
            "headroom_percent": headroom,
            "functions": Value::Object(funcs),
        });
        fs::write(
            budget_path(),
            serde_json::to_string_pretty(&doc).unwrap() + "\n",
        )
        .unwrap();
        println!("budgets rewritten at {}", budget_path().display());
        return;
    }

    assert!(
        missing.is_empty(),
        "no budget recorded for {missing:?}; run scripts/measure-contract-costs.sh --update"
    );
    assert!(
        over.is_empty(),
        "functions over their instruction budget: {over:?} (see table above). \
         If the increase is intentional, rerun with --update and commit gas-budgets.json."
    );
}

#[test]
fn headroom_rounds_up_to_whole_thousands() {
    assert_eq!(with_headroom(1_000_000, 10), 1_100_000);
    assert_eq!(with_headroom(1_000_001, 10), 1_101_000);
    assert_eq!(with_headroom(999, 0), 1_000);
}
