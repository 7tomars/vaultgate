use serde_json::Value;
use vaultgate_contract::logic::*;

const PROFILE: &[u8] = include_bytes!("../examples/profile.json");
const CHECK: &[u8] = include_bytes!("../examples/check.json");
const USER: &[u8] = &[0x11; 20];

fn profile() -> PrivateRiskProfile {
    parse_profile(PROFILE).expect("example profile is valid")
}

fn facts(json: &str) -> CheckInput {
    parse_check_input(json.as_bytes()).expect("check input is valid")
}

// ---- caller rules -------------------------------------------------------

#[test]
fn store_and_forget_are_self_only() {
    assert_eq!(self_only_key(Some(USER), false).unwrap(), record_key(USER));
    // A delegated (agent) call is rejected by the contract itself, even if a
    // grant mistakenly allowed store/forget.
    assert_eq!(
        self_only_key(Some(USER), true),
        Err(VaultError::DelegatedCallerNotAllowed)
    );
    assert_eq!(self_only_key(None, false), Err(VaultError::NoCallingUser));
}

#[test]
fn check_subject_is_the_calling_user() {
    assert_eq!(subject_key(Some(USER)).unwrap(), record_key(USER));
    assert_eq!(subject_key(None), Err(VaultError::NoCallingUser));
}

// ---- profile validation -------------------------------------------------

#[test]
fn example_profile_parses() {
    let p = profile();
    assert_eq!(p.max_single_asset_pct, 35.0);
    assert_eq!(p.daily_loss_floor_pct, 4.0);
    assert_eq!(p.watchlist.len(), 2);
    assert_eq!(p.risk_profile, Some(RiskProfile::Balanced));
}

#[test]
fn profile_validation_rejects_bad_values_without_echoing_them() {
    for bad in [
        r#"{"max_single_asset_pct":0,"daily_loss_floor_pct":4}"#,
        r#"{"max_single_asset_pct":100.1,"daily_loss_floor_pct":4}"#,
        r#"{"max_single_asset_pct":35,"daily_loss_floor_pct":-1}"#,
        r#"{"max_single_asset_pct":35,"daily_loss_floor_pct":4,"watchlist":{"btc":100}}"#,
        r#"{"max_single_asset_pct":35,"daily_loss_floor_pct":4,"watchlist":{"BTC":0}}"#,
        r#"{"max_single_asset_pct":35,"daily_loss_floor_pct":4,"watchlist":{"BTC":-5}}"#,
        r#"{"max_single_asset_pct":35,"daily_loss_floor_pct":4,"risk_profile":"yolo"}"#,
        r#"{"max_single_asset_pct":35,"daily_loss_floor_pct":4,"surprise":true}"#,
        r#"{"daily_loss_floor_pct":4}"#,
        r#"not json"#,
    ] {
        let err = parse_profile(bad.as_bytes()).unwrap_err().to_string();
        assert!(err.starts_with("invalid profile"), "{bad} -> {err}");
    }
    // The error must not quote the sealed values back.
    let err = parse_profile(
        br#"{"max_single_asset_pct":35.5,"daily_loss_floor_pct":4,"watchlist":{"BTC":12345.678,"bad symbol":1}}"#,
    )
    .unwrap_err()
    .to_string();
    assert!(!err.contains("35.5") && !err.contains("12345"), "{err}");
}

// ---- check input validation ---------------------------------------------

#[test]
fn check_input_validation() {
    assert!(parse_check_input(CHECK).is_ok());
    for bad in [
        r#"{}"#,
        r#"{"single_asset_pct_now":101}"#,
        r#"{"single_asset_pct_now":-0.5}"#,
        r#"{"daily_loss_pct_now":100.1}"#,
        r#"{"prices":{}}"#,
        r#"{"prices":{"BTC":0}}"#,
        r#"{"prices":{"btc":100}}"#,
        r#"{"unknown_fact":1}"#,
    ] {
        assert!(parse_check_input(bad.as_bytes()).is_err(), "{bad}");
    }
    // A profitable day is a negative loss and must be accepted.
    assert!(parse_check_input(br#"{"daily_loss_pct_now":-2.5}"#).is_ok());
}

// ---- rule semantics -----------------------------------------------------

#[test]
fn single_asset_rule_is_strictly_over() {
    let p = profile(); // cap 35%
    assert_eq!(
        evaluate(&p, &facts(r#"{"single_asset_pct_now":35.0}"#))["single_asset_over_limit"],
        Value::Bool(false),
        "exactly at the cap is not over it"
    );
    assert_eq!(
        evaluate(&p, &facts(r#"{"single_asset_pct_now":35.01}"#))["single_asset_over_limit"],
        Value::Bool(true)
    );
    assert_eq!(
        evaluate(&p, &facts(r#"{"single_asset_pct_now":10}"#))["single_asset_over_limit"],
        Value::Bool(false)
    );
}

#[test]
fn daily_loss_rule_is_at_or_over_the_floor() {
    let p = profile(); // floor 4%
    assert_eq!(
        evaluate(&p, &facts(r#"{"daily_loss_pct_now":4.0}"#))["daily_loss_breached"],
        Value::Bool(true),
        "reaching the floor breaches it"
    );
    assert_eq!(
        evaluate(&p, &facts(r#"{"daily_loss_pct_now":3.99}"#))["daily_loss_breached"],
        Value::Bool(false)
    );
    assert_eq!(
        evaluate(&p, &facts(r#"{"daily_loss_pct_now":-1.5}"#))["daily_loss_breached"],
        Value::Bool(false)
    );
}

#[test]
fn watchlist_rule_answers_per_supplied_symbol() {
    let p = profile(); // BTC alert-below 40000, SOL alert-below 50
    let answers = evaluate(
        &p,
        &facts(r#"{"prices":{"BTC":39999,"SOL":50,"ETH":10}}"#),
    );
    let w = &answers["watchlist_below_alert"];
    assert_eq!(w["BTC"], Value::Bool(true), "below the alert level");
    assert_eq!(w["SOL"], Value::Bool(false), "exactly at the level is not below it");
    // ETH is not in the sealed watchlist: same `false` as an above-alert
    // watchlist symbol, so membership is neither confirmed nor denied.
    assert_eq!(w["ETH"], Value::Bool(false));
}

#[test]
fn only_present_facts_are_answered() {
    let p = profile();
    let answers = evaluate(&p, &facts(r#"{"daily_loss_pct_now":1}"#));
    let obj = answers.as_object().unwrap();
    assert_eq!(obj.len(), 1);
    assert!(obj.contains_key("daily_loss_breached"));
    assert_eq!(rules_asked(&answers), 1);
}

#[test]
fn example_check_answers() {
    let answers = evaluate(&profile(), &parse_check_input(CHECK).unwrap());
    assert_eq!(answers["single_asset_over_limit"], Value::Bool(true)); // 42 > 35
    assert_eq!(answers["daily_loss_breached"], Value::Bool(false)); // 1.2 < 4
    assert_eq!(answers["watchlist_below_alert"]["BTC"], Value::Bool(false)); // 43320 >= 40000
    assert_eq!(answers["watchlist_below_alert"]["SOL"], Value::Bool(false)); // 56.35 >= 50
    assert_eq!(rules_asked(&answers), 3);
    assert!(!none_triggered(&answers));
}

// ---- privacy invariants -------------------------------------------------

fn assert_booleans_only(v: &Value) {
    match v {
        Value::Bool(_) => {}
        Value::Object(o) => o.values().for_each(assert_booleans_only),
        other => panic!("non-boolean leaked into answers: {other}"),
    }
}

#[test]
fn answers_contain_only_booleans() {
    let p = profile();
    for input in [
        r#"{"single_asset_pct_now":99,"daily_loss_pct_now":99,"prices":{"BTC":1,"SOL":1,"DOGE":1}}"#,
        r#"{"single_asset_pct_now":0,"daily_loss_pct_now":-100,"prices":{"BTC":1000000}}"#,
        r#"{"prices":{"BTC":40000}}"#,
    ] {
        let answers = evaluate(&p, &facts(input));
        assert_booleans_only(&answers);
        // No sealed number may appear in the serialized answers.
        let text = answers.to_string();
        for secret in ["35", "40000", "watchlist\":{"] {
            if secret == "watchlist\":{" {
                continue; // the rule name itself is public
            }
            assert!(!text.contains(secret), "{text} leaks {secret}");
        }
    }
}

#[test]
fn none_triggered_label() {
    let p = profile();
    let calm = evaluate(&p, &facts(r#"{"single_asset_pct_now":10,"daily_loss_pct_now":0}"#));
    assert!(none_triggered(&calm));
    let alert = evaluate(&p, &facts(r#"{"prices":{"BTC":1}}"#));
    assert!(!none_triggered(&alert));
}
