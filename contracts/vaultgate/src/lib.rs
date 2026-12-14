//! `z:<tenant>:vaultgate` — VaultGate, a private portfolio risk checker.
//! The user seals a risk profile (exposure cap, daily-loss floor, watchlist
//! alert levels) in the tenant vault; an agent they grant `check` can ask
//! yes/no questions against public market facts and never sees a value.
//!
//! Map (create it before first use, read/write for this contract only):
//! - `vault`: `hex(user DID)` → the user's sealed risk profile as JSON.
//!
//! Adapted from Terminal-3/agent-vault-starter (Apache-2.0), the official
//! reference implementation for this pattern.

extern crate alloc;

pub mod logic;

#[cfg(target_arch = "wasm32")]
mod guest {
    use alloc::format;
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;

    use serde_json::json;

    use super::logic::{self, VaultError};

    wit_bindgen::generate!({
        world: "vaultgate",
        path: "wit",
        generate_all,
    });

    use exports::z::vaultgate::contracts::{GenericInput, Guest};
    use host::interfaces::{kv_store, logging};
    use host::tenant::tenant_context;

    fn vault_map() -> String {
        format!("z:{}:{}", hex::encode(tenant_context::tenant_did()), logic::VAULT_MAP_TAIL)
    }

    fn input(req: &GenericInput) -> Result<&[u8], String> {
        req.input
            .as_deref()
            .ok_or_else(|| VaultError::InvalidInput("missing input".to_string()).to_string())
    }

    fn reply(value: serde_json::Value) -> Result<Vec<u8>, String> {
        serde_json::to_vec(&value).map_err(|e| e.to_string())
    }

    struct Component;

    impl Guest for Component {
        fn store(req: GenericInput) -> Result<Vec<u8>, String> {
            // Refused on a delegated call: only the owner writes their profile.
            let key = logic::self_only_key(
                tenant_context::calling_user_did().as_deref(),
                tenant_context::is_delegated(),
            )
            .map_err(|e| e.to_string())?;
            let profile = logic::parse_profile(input(&req)?).map_err(|e| e.to_string())?;
            let bytes = serde_json::to_vec(&profile).map_err(|e| e.to_string())?;
            kv_store::put(&vault_map(), &key, &bytes)?;
            // Never log a value, only that something happened.
            logging::info("store: risk profile sealed")?;
            reply(json!({ "stored": true, "custom": { "vault_op": "store" } }))
        }

        fn check(req: GenericInput) -> Result<Vec<u8>, String> {
            // The profile of whoever is being acted for — on an agent's call,
            // the user who granted it. The agent cannot name anyone else.
            let key = logic::subject_key(tenant_context::calling_user_did().as_deref())
                .map_err(|e| e.to_string())?;
            let facts = logic::parse_check_input(input(&req)?).map_err(|e| e.to_string())?;
            let bytes = kv_store::get(&vault_map(), &key)?
                .ok_or_else(|| VaultError::NoProfile.to_string())?;
            let profile: logic::PrivateRiskProfile =
                serde_json::from_slice(&bytes).map_err(|_| VaultError::CorruptProfile.to_string())?;
            let answers = logic::evaluate(&profile, &facts);
            // `custom` is lifted off the response by the node and stored as
            // labels on this call's activity-log entry. Labels carry counts
            // and a boolean only — never a threshold or symbol.
            reply(json!({
                "answers": answers,
                "custom": {
                    "vault_op": "check",
                    "rules_asked": logic::rules_asked(&answers).to_string(),
                    "none_triggered": logic::none_triggered(&answers).to_string(),
                },
            }))
        }

        fn forget(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::self_only_key(
                tenant_context::calling_user_did().as_deref(),
                tenant_context::is_delegated(),
            )
            .map_err(|e| e.to_string())?;
            let deleted = kv_store::delete(&vault_map(), &key)?;
            logging::info("forget: risk profile deleted")?;
            reply(json!({ "deleted": deleted, "custom": { "vault_op": "forget" } }))
        }
    }

    export!(Component);
}
