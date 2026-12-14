# Vault contract spec (Rust -> WASM, TEE) — BUILT OFFLINE 11 Des 2026

Status: **implemented + compiled + unit-tested offline** in
[`vaultgate/`](vaultgate/) (adapted from the official
Terminal-3/agent-vault-starter, Apache-2.0). Artifact:
`vaultgate/target/wasm32-wasip2/release/vaultgate_contract.wasm`
(183.455 byte, `wasm-tools validate` OK, export `z:vaultgate/contracts@0.1.0`).
Registering/deploying waits for credits (saldo masih 0 per 11 Des 2026) —
register with tail `vaultgate`, then create the private `vault` map with
readers/writers = the returned `contract_id` only.

Official docs followed:
- Write: https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract.md
- Build: https://docs.terminal3.io/developers/adk/get-started/walkthrough/build-contract.md
- Register: https://docs.terminal3.io/developers/adk/get-started/walkthrough/register-contract.md
- Test: https://docs.terminal3.io/developers/adk/get-started/walkthrough/test.md

## Contract: `vaultgate` (tenant-local name; lives in the user's `z:<tid>:` namespace)

Stores one sealed `PrivateRiskProfile` per user DID in its own vault map.
Only this contract can read the map. Functions:

| Function | Who may call | Behaviour |
|---|---|---|
| `store` | The data owner ONLY (self call, `is_delegated == false`) | Seals/replaces the caller's own profile. MUST reject every delegated call. |
| `check` | An agent WITH a per-function grant from that user | Input = public market facts + rule names. Output = yes/no per rule. MUST NOT return any stored value, threshold, or watchlist content in any field or error. |
| `forget` | The data owner ONLY | Deletes the caller's profile. Agents are never granted this. |

## Check rules (v1, deterministic — no LLM inside the contract)

- `single_asset_over_limit`: `singleAssetPctNow > maxSingleAssetPct`
- `daily_loss_breached`: `dailyLossPctNow >= dailyLossFloorPct`
- `watchlist_below_alert`: per symbol present in BOTH the public input and the
  sealed watchlist: `priceNow < alertBelow[symbol]` — answer per symbol as a
  boolean only; symbols not in the sealed watchlist are not confirmed/denied
  beyond the boolean for symbols the agent itself supplied.

## Security invariants to test (Fase 3)

1. Agent without a grant -> node refuses before contract runs (403).
2. Agent with `check` grant calling `store`/`forget` -> 403 `function_not_delegated`.
3. Even a (mistakenly) granted delegated `store` -> contract itself rejects it.
4. `check` output contains ONLY booleans — fuzz inputs and diff output keys.
5. One user's agent grant never reads another user's record (`pii_did` scoping).
