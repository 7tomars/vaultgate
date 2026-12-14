/**
 * VaultGate beta — seal YOUR OWN risk profile with YOUR OWN Terminal 3 key.
 *
 * 1. Claim your free test credits + developer key (shown once):
 *    https://www.terminal3.io/claim-page
 * 2. export T3N_API_KEY="0x..."   (your key, your terminal — never share it)
 * 3. Edit the profile below to your real limits, then:
 *    npx tsx src/betaStore.ts
 *
 * This stores your profile sealed in the VaultGate TEE contract and grants
 * the VaultGate Checker agent exactly one function: `check` (yes/no only).
 * The agent never sees your limits. Revoke anytime via member delegation.
 */
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getNodeUrl,
  getContractVersion,
  fanOutGrant,
  type BoundGrant,
} from "@terminal3/t3n-sdk";

const CONTRACT = "z:92bed6828581f323e572ba8623d6d39877883e9b:vaultgate";
const AGENT_DID = "did:t3n:9d2f27b3b87e1c6b38f999f7b528b19d5ab16a93";

// --- EDIT THESE to your own limits -------------------------------------------
const profile = {
  max_single_asset_pct: 25, // largest share one asset may take, %
  daily_loss_floor_pct: 5, // daily loss % that must not be reached
  watchlist: { BTC: 90000, SOL: 150 }, // symbol -> alert-below price
  risk_profile: "balanced" as const, // conservative | balanced | aggressive
};
// -----------------------------------------------------------------------------

const apiKey = process.env.T3N_API_KEY;
if (!apiKey) {
  console.error('T3N_API_KEY not set. Claim a key at https://www.terminal3.io/claim-page then: export T3N_API_KEY="0x..."');
  process.exit(1);
}

const env = "testnet" as const;
setEnvironment(env);
const address = eth_get_address(apiKey);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor(env),
  wasmComponent: await loadWasmComponent(),
  handlers: { EthSign: metamask_sign(address, undefined, apiKey) },
});
await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
console.log("your DID:", did.value);

const contractVersion = await getContractVersion(getNodeUrl(), CONTRACT);
const stored = await t3n.executeAndDecode({
  contract_id: CONTRACT,
  contract_version: contractVersion,
  function_name: "store",
  input: profile,
});
console.log("profile sealed:", JSON.stringify(stored));

await t3n.updateMemberDelegation(
  fanOutGrant<BoundGrant>(
    { grantee: AGENT_DID, contract_id: CONTRACT, scopes: [], allowed_hosts: [] },
    ["check"],
  ),
);
console.log("granted VaultGate Checker agent -> check only (yes/no, never your values)");
console.log("Done. Tell the VaultGate team your DID so they can run a check for you.");
