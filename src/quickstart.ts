/**
 * VaultGate — guarded quickstart (based on the official Terminal 3 docs, 2026-12-04)
 * Sources:
 *  - https://docs.terminal3.io/developers/adk/get-started/quickstart
 *  - https://docs.terminal3.io/developers/adk/get-started/create-organisation
 *
 * SAFETY RULES baked into this file:
 *  - No key, no run: exits before any network call when T3N_API_KEY is missing.
 *  - Tenant DID is read back from authenticate() — never derived or hard-coded.
 *  - Organisation / agent creation is NOT idempotent on T3N: every unguarded
 *    run creates a NEW org/agent. Both are guarded by ORG_DID / AGENT_DID env.
 *  - The agent API key is shown ONCE by the platform. This script prints the
 *    export line once at creation time only; it never writes keys to disk.
 *  - Funding only happens behind the explicit --fund-agent flag.
 */
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  toBaseUnits,
  formatTokens,
  getNodeUrl,
} from "@terminal3/t3n-sdk";

const apiKey = process.env.T3N_API_KEY;
if (!apiKey) {
  console.error(
    "T3N_API_KEY is not set. Claim it once at the Terminal 3 claim page, " +
      "store it in a vault, and export it in your shell. Nothing was created.",
  );
  process.exit(1);
}

const env = (process.env.T3N_ENV ?? "testnet") as "testnet" | "production";
setEnvironment(env);

const wasmComponent = await loadWasmComponent();
const address = eth_get_address(apiKey);

const t3n = new T3nClient({
  // trustAnchor is REQUIRED — the constructor throws without it.
  // resolveTrustAnchor verifies you are talking to a genuine T3N enclave.
  trustAnchor: await resolveTrustAnchor(env),
  wasmComponent,
  handlers: {
    EthSign: metamask_sign(address, undefined, apiKey),
  },
});

await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value; // did:t3n:<40 hex> — always read it back like this
console.log("Connected as tenant:", tenantDid);

// NOTE: TenantClient wiring (tenant.tenant.me()) is the next dev-env step —
// verify its exact constructor against the SDK Reference before enabling it:
// https://docs.terminal3.io/developers/adk/reference
console.log("Balance (available):", formatTokens((await t3n.getBalance()).available));

// --- Organisation (guarded, NOT idempotent) --------------------------------
let orgDid = process.env.ORG_DID;
if (!orgDid) {
  const org = await t3n.createOrganisation("VaultGate");
  orgDid = org.value;
  console.log(`Created organisation ${orgDid}`);
  console.log(`Next: export ORG_DID="${orgDid}"  (do NOT re-run without it)`);
} else {
  const mine = (await t3n.myOrgs()).map((d) => d.value);
  if (!mine.includes(orgDid)) {
    console.warn(`Warning: ORG_DID ${orgDid} is not in myOrgs() — check for typos.`);
  }
}

// --- Agent (guarded, NOT idempotent; key shown once) ------------------------
let agentDid = process.env.AGENT_DID;
if (!agentDid) {
  const agent = await t3n.createAgent(orgDid, "VaultGate Checker");
  agentDid = agent.agentDid.value;
  console.log(`Created agent ${agentDid}`);
  // agent.apiKey is shown ONCE and cannot be recovered. Copy it straight into
  // an encrypted vault — never into this repo, a log file, or chat.
  console.log('Next: export AGENT_DID="' + agentDid + '" and store the agent apiKey securely (printed by the platform at creation).');
} else {
  console.log("Reusing existing agent from AGENT_DID:", agentDid);
}

// --- Funding (explicit flag only) -------------------------------------------
// A new agent starts at 0 credits and pays for its own calls.
// Fund from YOUR balance (not the org's — a new org's balance is zero).
if (process.argv.includes("--fund-agent")) {
  await t3n.fundAgent(agentDid, toBaseUnits(5)); // 5 credits
  console.log(`Funded ${agentDid} with 5 credits`);
}

console.log("Node URL:", getNodeUrl());
console.log("Done. No contract was called — see src/vaultCheck.ts for store/grant/check.");
