# vaultgate-contract

VaultGate — a private portfolio risk checker on Terminal 3 (T3N). The user
seals a risk profile (single-asset exposure cap, daily-loss floor, watchlist
alert levels) inside the T3N enclave. An agent the user has granted `check`
presents public market facts and gets yes/no answers back. It never sees a
threshold, an alert level, or the watchlist.

Adapted from [Terminal-3/agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter)
(Apache-2.0), the official reference implementation for the ADK vault
walkthrough. The host ABI (`wit/deps/`, `tenant-base` world) is unchanged;
the record, rules, and naming are VaultGate's.

| Function | Who may call it | What it does |
|---|---|---|
| `store` | The profile owner, for themselves | Validates the profile and seals it in `z:<tid>:vault` under the owner's DID. Delegated calls are rejected by the contract itself. |
| `check` | The owner, or an agent they granted | Answers the rules asked with `true` / `false` only. |
| `forget` | The profile owner, for themselves | Deletes the owner's profile. Delegated calls are rejected. |

`examples/profile.json` is a fictional profile; `examples/check.json` is a
`check` input of public market facts.

## Rules (deterministic, no LLM inside the contract)

| Answer | Input fact | True when |
|---|---|---|
| `single_asset_over_limit` | `single_asset_pct_now` | current largest single-asset share **>** sealed cap |
| `daily_loss_breached` | `daily_loss_pct_now` | today's loss **>=** sealed floor |
| `watchlist_below_alert` | `prices` (symbol → price) | per supplied symbol: price **<** sealed alert level; `false` if the symbol is not in the sealed watchlist (membership is neither confirmed nor denied) |

Only facts present in the input are answered. Answers contain booleans only —
no value, threshold, or watchlist content in any field, error, or log line.

## Build and test

```bash
rustup target add wasm32-wasip2
cargo test                                        # native logic tests
cargo build --target wasm32-wasip2 --release      # WASM component
# → target/wasm32-wasip2/release/vaultgate_contract.wasm
wasm-tools component wit target/wasm32-wasip2/release/vaultgate_contract.wasm
```

Register (once credits are available) with tail `vaultgate`, then create the
private `vault` map with readers/writers = the returned `contract_id` only.
See the ADK walkthrough: write → build → register → invoke.

The host interfaces in `wit/deps/` are vendored from the Trinity release
`testnet-v1.0.12` (`host:interfaces@2.4.0`, `host:tenant@2.0.0`), the imports
of the `tenant-base` world. Re-vendor them from the release you deploy to if
it changes.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
