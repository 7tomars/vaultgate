/**
 * VaultGate — live test (Jalur B, 14 Des 2026): store → grant check-only →
 * agent check (yes/no) → negative tests (agent store/forget must 403) →
 * activity log evidence. Demo profile is fictional. No keys printed.
 */
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  formatTokens,
  getNodeUrl,
  getContractVersion,
  fanOutGrant,
  invoke,
  type BoundGrant,
} from "@terminal3/t3n-sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const stateFile = join(here, "..", "..", "..", "hidden_files", "state.json");
const state = JSON.parse(readFileSync(stateFile, "utf8"));
const contractName: string = state.contract_name;
if (!contractName) throw new Error("state.json missing contract_name — register first");

const { privateKey } = JSON.parse(
  readFileSync(join(homedir(), ".t3n", "claim-key.json"), "utf8"),
) as { privateKey: string };
const agentKey = JSON.parse(
  readFileSync(join(homedir(), ".t3n", "agent-key.json"), "utf8"),
) as { apiKey: string; agentDid: string; orgDid: string };
process.env.T3N_API_KEY = privateKey;

const env = "testnet" as const;
setEnvironment(env);
const address = eth_get_address(privateKey);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor(env),
  wasmComponent: await loadWasmComponent(),
  handlers: { EthSign: metamask_sign(address, undefined, privateKey) },
});
await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value;
console.log("tenant DID:", tenantDid);
console.log("agent DID:", agentKey.agentDid);
console.log("contract:", contractName);
console.log("balance before:", formatTokens((await t3n.getBalance()).available), "credits");

const contractVersion = await getContractVersion(getNodeUrl(), contractName);
console.log("contract version:", contractVersion);

// 1. Store fictional demo profile (self call, no grant needed)
const stored = await t3n.executeAndDecode({
  contract_id: contractName,
  contract_version: contractVersion,
  function_name: "store",
  input: {
    max_single_asset_pct: 25,
    daily_loss_floor_pct: 5,
    watchlist: { BTC: 90000, SOL: 150 },
    risk_profile: "balanced",
  },
});
console.log("store:", JSON.stringify(stored));

// 2. Grant agent `check` only
await t3n.updateMemberDelegation(
  fanOutGrant<BoundGrant>(
    { grantee: agentKey.agentDid, contract_id: contractName, scopes: [], allowed_hosts: [] },
    ["check"],
  ),
);
console.log("granted agent -> check only");

// 3. Agent check with public facts
const checkResult = await invoke({
  baseUrl: getNodeUrl(),
  apiKey: agentKey.apiKey,
  request: {
    contract_id: contractName,
    contract_version: contractVersion,
    function_name: "check",
    pii_did: tenantDid,
    input: {
      single_asset_pct_now: 31,
      daily_loss_pct_now: 2,
      prices: { BTC: 85000, SOL: 200, DOGE: 0.1 },
    },
  },
});
console.log("agent check:", JSON.stringify(checkResult));

// 4. Negative tests: agent store + forget must be refused (403)
const negatives: Record<string, string> = {};
for (const fn of ["store", "forget"]) {
  try {
    await invoke({
      baseUrl: getNodeUrl(),
      apiKey: agentKey.apiKey,
      request: {
        contract_id: contractName,
        contract_version: contractVersion,
        function_name: fn,
        pii_did: tenantDid,
        input: {},
      },
    });
    negatives[fn] = "UNEXPECTED SUCCESS";
  } catch (err) {
    const e = err as Error & { status?: number };
    negatives[fn] = `refused status=${e.status ?? "?"}: ${e.message}`;
  }
  console.log(`agent ${fn}:`, negatives[fn]);
}

// 5. Activity log evidence
let logEntries: unknown[] = [];
try {
  const page = await t3n.getActivityLog({ limit: 20, custom: { vault_op: "check" } });
  logEntries = page.entries.map((entry) => { const e = entry as unknown as Record<string, unknown>; return {
    caller_type: e.caller_type,
    actor: e.actor,
    on_behalf_of: e.on_behalf_of,
    function: e.function,
    outcome: e.outcome,
    custom: e.custom,
  }; });
  for (const e of logEntries) console.log("log:", JSON.stringify(e));
} catch (err) {
  console.log("activity log read failed:", (err as Error).message);
}

console.log("balance after:", formatTokens((await t3n.getBalance()).available), "credits");

const evidence = {
  at: new Date().toISOString(),
  tenantDid,
  agentDid: agentKey.agentDid,
  orgDid: agentKey.orgDid,
  contractName,
  contract_id: state.contract_id,
  contractVersion,
  stored,
  checkResult,
  negatives,
  logEntries,
};
writeFileSync(
  join(here, "..", "..", "..", "hidden_files", "live-test-evidence.json"),
  JSON.stringify(evidence, null, 2),
);
console.log("evidence saved to hidden_files/live-test-evidence.json");
