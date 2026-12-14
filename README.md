# VaultGate — Private Portfolio Risk Checker

**Built for the Terminal 3 Build+Scale Agent Micro Grant (DoraHacks, closes 24 Dec 2026 22:59 WIB).**
**Status: LIVE on Terminal 3 testnet (Dec 14, 2026).** Tenant `did:t3n:92bed6828581f323e572ba8623d6d39877883e9b`, org `VaultGate`, agent `VaultGate Checker` (`did:t3n:9d2f27b3b87e1c6b38f999f7b528b19d5ab16a93`), contract `z:92bed6828581f323e572ba8623d6d39877883e9b:vaultgate` v0.1.0 (contract_id 1291), private map `vault` readable/writable only by that contract. Live test passed: agent granted `check` only, yes/no answers correct, agent `store`/`forget` refused with 403. Agent card: `agent-card.json` (ERC-8004, real agent DID) hosted and published on Terminal 3 testnet Dec 14, 2026 — public read: https://cn-api.sg.testnet.t3n.terminal3.io/api/agent-card/did:t3n:9d2f27b3b87e1c6b38f999f7b528b19d5ab16a93

## The problem

You want an AI agent watching your portfolio risk — alert you when one asset
grows past your personal limit, when daily loss breaks your floor, when a
watchlist coin crosses your alert level. But those limits *are* private data.
Handing them to an LLM agent in plaintext leaks them into prompts, logs, and
third-party providers.

## How VaultGate solves it (Terminal 3 / T3N vault pattern)

1. **You seal your profile** — max single-asset %, daily-loss floor, watchlist
   alert levels, risk tier — into a TEE vault contract under your own DID.
   Only the contract can read it.
2. **You grant the agent one function** — `check`, on this one contract.
   Not `store`, not `forget`, no outbound hosts. Grants expire after 90 days
   and can be revoked.
3. **The agent asks yes/no questions** with public market facts ("asset X is
   now 31% of the portfolio — over this user's limit?"). The contract answers
   booleans only. The agent, and any LLM writing the report, **never sees a
   single raw value from your profile**.
4. **Every check is in the org activity log** — agent as actor, you as
   `on_behalf_of` — a tamper-evident audit trail.

The trust is enforced by the platform (TEE + per-function delegation), not by
promising the agent will behave.

## Layout

```
src/cli.ts          VaultGate v1 CLI: `status` and agent `check` (yes/no only)
src/liveTest.ts     Live store/grant/check + negative 403 test (evidence run Dec 14)
src/quickstart.ts   Guarded auth + organisation/agent provisioning (env-guarded, NOT idempotent on T3N)
src/vaultCheck.ts   store/grant/check pattern; dry-run by default
src/agentCard.ts    ERC-8004 agent-card validator (16 KiB T3N hosting limit)
agent-card.json     Real agent card (agent DID above; hosted + published on testnet)
examples/           Example private profile + agent card template
contracts/          Vault contract (Rust->WASM, registered on testnet)
```

## Setup (later — needs the account owner's own claim step)

> The developer key is claimed by the account owner at the Terminal 3 claim
> page. It is shown **once**. It is never committed, logged, or shared here.

```bash
npm install            # Node >= 18, installs @terminal3/t3n-sdk (latest) + tsx
cp .env.example .env   # fill locally only; .env is git-ignored
npm run quickstart     # prints your tenant DID from authenticate()
npm run quickstart -- --fund-agent   # explicit: fund the agent 5 credits
npm run check          # dry-run explanation of store/grant/check
npm run card -- agent-card.json   # validate the real agent card
npm run cli -- status             # tenant/agent/contract/balance
npm run cli -- check --single 31 --loss 2 --price BTC=85000 --price SOL=200
```

Warnings that matter:
- Creating an organisation or agent is **not idempotent** — always export
  `ORG_DID` / `AGENT_DID` after first creation, or you will create duplicates.
- A new agent starts at **0 credits** and pays for its own calls; only an
  organisation admin can create/fund agents.
- Never derive or hard-code a DID. Always read `did.value` / `t3n whoami`.

## Try it as a beta user (your own key, your own DID)

1. Claim free test credits + a developer key (shown once): https://www.terminal3.io/claim-page
2. `git clone https://github.com/7tomars/vaultgate && cd vaultgate && npm install`
3. Edit the profile in `src/betaStore.ts` to your own limits.
4. `export T3N_API_KEY="0x..."` (your key, your terminal — never share it)
5. `npx tsx src/betaStore.ts`

That seals your profile in the VaultGate TEE contract and grants the VaultGate
Checker agent (`did:t3n:9d2f27b3b87e1c6b38f999f7b528b19d5ab16a93`) exactly one
function: `check`. It can ask yes/no questions; it never sees your values.
Send the team your DID and they will run a check against public market facts
for you. Feedback welcome.

## Docs (primary sources)

- Quickstart: https://docs.terminal3.io/developers/adk/get-started/quickstart
- Create an organisation: https://docs.terminal3.io/developers/adk/get-started/create-organisation
- Store, grant and check: https://docs.terminal3.io/developers/adk/get-started/walkthrough/invoke-contract.md
- Register a public agent: https://docs.terminal3.io/developers/agents/register-agent.md
- SDK & API reference: https://docs.terminal3.io/developers/adk/reference
- Full docs index: https://docs.terminal3.io/llms.txt

## License

MIT (contract adapted from Terminal-3/agent-vault-starter, Apache-2.0 — see contracts/vaultgate/LICENSE).
