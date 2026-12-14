//! Pure logic for VaultGate: sealed risk-profile validation, caller rules and
//! the deterministic yes/no checks. Nothing here touches the host, so it all
//! runs under `cargo test`.
//!
//! Privacy invariants enforced here:
//! - `check` answers contain ONLY booleans (plus per-symbol booleans for
//!   symbols the caller itself supplied). No threshold, alert level, or
//!   watchlist content ever leaves through an answer, error, or log.
//! - A supplied symbol that is NOT in the sealed watchlist answers `false`,
//!   exactly like a watchlist symbol whose price is above its alert level,
//!   so the answer never confirms or denies watchlist membership.
//! - Validation errors name the field, never the value.

use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::fmt;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub const VAULT_MAP_TAIL: &str = "vault";

const MAX_WATCHLIST: usize = 64;
const MAX_PRICES: usize = 64;

/// The sealed per-user record. Stored as JSON under `hex(user DID)` in the
/// tenant `vault` map; only this contract can read that map.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrivateRiskProfile {
    /// Largest share of the portfolio a single asset may take, percent (0, 100].
    pub max_single_asset_pct: f64,
    /// Daily loss (percent of portfolio, positive = loss) that must not be
    /// reached or exceeded, (0, 100].
    pub daily_loss_floor_pct: f64,
    /// symbol -> alert-below price. Sealed: never returned by `check`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub watchlist: BTreeMap<String, f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk_profile: Option<RiskProfile>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RiskProfile {
    Conservative,
    Balanced,
    Aggressive,
}

/// Public market facts an agent may present to `check`. Only the facts
/// present are answered. All values here are public; the profile is not.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckInput {
    /// Current largest single-asset share of the portfolio, percent [0, 100].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub single_asset_pct_now: Option<f64>,
    /// Today's loss so far, percent; negative means the day is in profit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily_loss_pct_now: Option<f64>,
    /// symbol -> current public price.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prices: Option<BTreeMap<String, f64>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultError {
    NoCallingUser,
    DelegatedCallerNotAllowed,
    InvalidInput(String),
    InvalidProfile(String),
    NoProfile,
    CorruptProfile,
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoCallingUser => {
                f.write_str("no calling user: call this contract through an authenticated T3N session")
            }
            Self::DelegatedCallerNotAllowed => {
                f.write_str("only the profile owner can do this for themselves; an agent cannot")
            }
            Self::InvalidInput(e) => write!(f, "invalid input: {e}"),
            Self::InvalidProfile(e) => write!(f, "invalid profile: {e}"),
            Self::NoProfile => f.write_str("no risk profile stored for this user"),
            Self::CorruptProfile => f.write_str("stored risk profile could not be read"),
        }
    }
}

/// `store` and `forget`: only the owner, acting for themselves. The record
/// key is their own DID, so nobody can write or delete another user's row.
/// A delegated (agent) call is rejected here even if a grant mistakenly
/// allowed the function.
pub fn self_only_key(calling_user: Option<&[u8]>, is_delegated: bool) -> Result<Vec<u8>, VaultError> {
    let user = calling_user.ok_or(VaultError::NoCallingUser)?;
    if is_delegated {
        return Err(VaultError::DelegatedCallerNotAllowed);
    }
    Ok(record_key(user))
}

/// `check`: the owner, or an agent they granted. On a delegated call the
/// host sets `calling-user-did` to the granting user (`pii_did`), so the
/// agent can only ever reach the profile of whoever granted it.
pub fn subject_key(calling_user: Option<&[u8]>) -> Result<Vec<u8>, VaultError> {
    calling_user.map(record_key).ok_or(VaultError::NoCallingUser)
}

pub fn record_key(did: &[u8]) -> Vec<u8> {
    hex::encode(did).into_bytes()
}

pub fn parse_profile(bytes: &[u8]) -> Result<PrivateRiskProfile, VaultError> {
    // serde's message can quote the offending value, so it is not passed on.
    let profile: PrivateRiskProfile = serde_json::from_slice(bytes).map_err(|e| {
        VaultError::InvalidProfile(format!(
            "not a risk profile (line {}, column {})",
            e.line(),
            e.column()
        ))
    })?;
    validate_profile(&profile)?;
    Ok(profile)
}

fn validate_profile(p: &PrivateRiskProfile) -> Result<(), VaultError> {
    let bad = |field: &str, why: &str| Err(VaultError::InvalidProfile(format!("{field}: {why}")));
    if !is_pct(p.max_single_asset_pct) || p.max_single_asset_pct == 0.0 {
        return bad("max_single_asset_pct", "must be a finite percent in (0, 100]");
    }
    if !is_pct(p.daily_loss_floor_pct) || p.daily_loss_floor_pct == 0.0 {
        return bad("daily_loss_floor_pct", "must be a finite percent in (0, 100]");
    }
    if p.watchlist.len() > MAX_WATCHLIST {
        return bad("watchlist", "too many entries");
    }
    for (symbol, alert_below) in &p.watchlist {
        if !is_symbol(symbol) {
            return bad("watchlist", "symbols must be 1-16 chars of A-Z, 0-9, '-' or '.'");
        }
        if !alert_below.is_finite() || *alert_below <= 0.0 {
            return bad("watchlist", "alert levels must be finite and positive");
        }
    }
    Ok(())
}

pub fn parse_check_input(bytes: &[u8]) -> Result<CheckInput, VaultError> {
    // The check input is agent-supplied public data, so serde's message is
    // safe to pass on here (unlike the sealed profile above).
    let input: CheckInput =
        serde_json::from_slice(bytes).map_err(|e| VaultError::InvalidInput(e.to_string()))?;
    let bad = |field: &str, why: &str| Err(VaultError::InvalidInput(format!("{field}: {why}")));
    if let Some(v) = input.single_asset_pct_now {
        if !is_pct(v) {
            return bad("single_asset_pct_now", "must be a finite percent in [0, 100]");
        }
    }
    if let Some(v) = input.daily_loss_pct_now {
        if !v.is_finite() || !(-100.0..=100.0).contains(&v) {
            return bad("daily_loss_pct_now", "must be a finite percent in [-100, 100]");
        }
    }
    if let Some(prices) = &input.prices {
        if prices.is_empty() {
            return bad("prices", "must not be empty; leave it out to skip the watchlist rule");
        }
        if prices.len() > MAX_PRICES {
            return bad("prices", "too many entries");
        }
        for (symbol, price) in prices {
            if !is_symbol(symbol) {
                return bad("prices", "symbols must be 1-16 chars of A-Z, 0-9, '-' or '.'");
            }
            if !price.is_finite() || *price <= 0.0 {
                return bad("prices", "prices must be finite and positive");
            }
        }
    }
    if input.single_asset_pct_now.is_none()
        && input.daily_loss_pct_now.is_none()
        && input.prices.is_none()
    {
        return bad("input", "present at least one market fact");
    }
    Ok(input)
}

/// Deterministic yes/no answers. Rule semantics (v1 spec):
/// - `single_asset_over_limit`: `single_asset_pct_now > max_single_asset_pct`
/// - `daily_loss_breached`: `daily_loss_pct_now >= daily_loss_floor_pct`
/// - `watchlist_below_alert`: per supplied symbol, `price < alert_below`;
///   `false` when the symbol is not in the sealed watchlist (membership is
///   neither confirmed nor denied).
///
/// The returned object contains booleans only.
pub fn evaluate(profile: &PrivateRiskProfile, input: &CheckInput) -> Value {
    let mut answers = Map::new();
    if let Some(now) = input.single_asset_pct_now {
        answers.insert(
            "single_asset_over_limit".to_string(),
            json!(now > profile.max_single_asset_pct),
        );
    }
    if let Some(now) = input.daily_loss_pct_now {
        answers.insert(
            "daily_loss_breached".to_string(),
            json!(now >= profile.daily_loss_floor_pct),
        );
    }
    if let Some(prices) = &input.prices {
        let mut per_symbol = Map::new();
        for (symbol, price) in prices {
            let below = profile
                .watchlist
                .get(symbol)
                .map(|alert_below| price < alert_below)
                .unwrap_or(false);
            per_symbol.insert(symbol.clone(), json!(below));
        }
        answers.insert("watchlist_below_alert".to_string(), Value::Object(per_symbol));
    }
    Value::Object(answers)
}

/// Number of rules answered (watchlist counts once, however many symbols).
pub fn rules_asked(answers: &Value) -> usize {
    answers.as_object().map(|o| o.len()).unwrap_or(0)
}

/// True when every answered rule is `false` (no limit breached, no alert
/// triggered). Used only as an activity-log label.
pub fn none_triggered(answers: &Value) -> bool {
    fn any_true(v: &Value) -> bool {
        match v {
            Value::Bool(b) => *b,
            Value::Object(o) => o.values().any(any_true),
            _ => false,
        }
    }
    !any_true(answers)
}

fn is_pct(v: f64) -> bool {
    v.is_finite() && (0.0..=100.0).contains(&v)
}

fn is_symbol(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 16
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
}
