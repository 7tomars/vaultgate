/**
 * VaultGate — register contract + create private map (Jalur B, 14 Des 2026).
 * Guarded by hidden_files/state.json: aborts if contract_id already recorded.
 * contract_id is saved immediately after registration (no API to fetch it later).
 */
import {
  T3nClient,
  TenantClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  formatTokens,
  getNodeUrl,
} from "@terminal3/t3n-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const stateFile = join(here, "..", "..", "..", "hidden_files", "state.json");
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
if (state.contract_id) {
  console.error("state.json already has contract_id", state.contract_id, "— aborting to avoid duplicate registration.");
  process.exit(1);
}

const { privateKey } = JSON.parse(
  readFileSync(join(homedir(), ".t3n", "claim-key.json"), "utf8"),
) as { privateKey: string };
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
console.log("tenant DID:", did.value);
console.log("balance before:", formatTokens((await t3n.getBalance()).available), "credits");

const tenant = new TenantClient({
  t3n,
  tenantDid: did.value,
  environment: env,
  baseUrl: getNodeUrl(),
});

try {
  const me = await tenant.tenant.me();
  console.log("tenant.me:", JSON.stringify(me));
} catch (e) {
  console.log("tenant.me failed, trying tenant.claim():", (e as Error).message);
  const claimed = await tenant.tenant.claim();
  console.log("tenant.claim:", JSON.stringify(claimed));
}

const wasmPath = join(
  here, "..", "contracts", "vaultgate", "target", "wasm32-wasip2", "release", "vaultgate_contract.wasm",
);
const wasm = readFileSync(wasmPath);
console.log("wasm bytes:", wasm.length);

const reg = await tenant.contracts.register({ tail: "vaultgate", version: "0.1.0", wasm });
console.log("registered:", JSON.stringify(reg));
state.contract_id = reg.contract_id;
state.contract_name = reg.name;
state.contract_version = "0.1.0";
state.tenantDid = did.value;
state.registeredAt = new Date().toISOString();
writeFileSync(stateFile, JSON.stringify(state, null, 2));
console.log("contract_id saved to hidden_files/state.json");

const map = await tenant.maps.create({
  tail: "vault",
  visibility: "private",
  writers: { only: [reg.contract_id] },
  readers: { only: [reg.contract_id] },
});
console.log("map created:", JSON.stringify(map));
state.map_tail = "vault";
state.map_createdAt = new Date().toISOString();
writeFileSync(stateFile, JSON.stringify(state, null, 2));

console.log("balance after:", formatTokens((await t3n.getBalance()).available), "credits");
console.log("STATE contract_id=" + reg.contract_id + " name=" + reg.name);
