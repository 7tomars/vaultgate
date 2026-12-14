/**
 * VaultGate v1 CLI — thin product surface over the live Terminal 3 contract.
 *
 * Commands:
 *   npm run cli -- status
 *       Tenant DID, agent DID, contract, and credit balance (no keys printed).
 *   npm run cli -- check --single 31 --loss 2 --price BTC=85000 --price SOL=200
 *       Agent asks the sealed profile yes/no questions with public facts.
 *       The agent is delegated ONLY `check`; raw thresholds never leave the vault.
 *
 * Keys are read from ~/.t3n/claim-key.json and ~/.t3n/agent-key.json
 * (chmod 600, outside the repo) and are never printed or logged.
 * State (contract name/id, tenant DID) comes from ../../hidden_files/state.json
 * when present, else VAULTGATE_CONTRACT / VAULTGATE_TENANT_DID env vars.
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
  invoke,
} from "@terminal3/t3n-sdk";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const stateFile = join(here, "..", "..", "..", "hidden_files", "state.json");
const state = existsSync(stateFile)
  ? (JSON.parse(readFileSync(stateFile, "utf8")) as Record<string, string>)
  : {};

const contractName = process.env.VAULTGATE_CONTRACT ?? state.contract_name;
const tenantDid = process.env.VAULTGATE_TENANT_DID ?? state.tenantDid;
if (!contractName || !tenantDid) {
  console.error("Missing contract/tenant DID — set VAULTGATE_CONTRACT and VAULTGATE_TENANT_DID, or provide hidden_files/state.json.");
  process.exit(1);
}

function readJson(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

async function status() {
  const { privateKey } = readJson(join(homedir(), ".t3n", "claim-key.json")) as { privateKey: string };
  const agent = readJson(join(homedir(), ".t3n", "agent-key.json")) as { agentDid: string; orgDid: string };
  setEnvironment("testnet");
  const address = eth_get_address(privateKey);
  const t3n = new T3nClient({
    trustAnchor: await resolveTrustAnchor("testnet"),
    wasmComponent: await loadWasmComponent(),
    handlers: { EthSign: metamask_sign(address, undefined, privateKey) },
  });
  await t3n.handshake();
  const did = await t3n.authenticate(createEthAuthInput(address));
  console.log("tenant DID :", did.value);
  console.log("org DID    :", agent.orgDid);
  console.log("agent DID  :", agent.agentDid);
  console.log("contract   :", contractName, `(id ${state.contract_id ?? "?"})`);
  console.log("balance    :", formatTokens((await t3n.getBalance()).available), "test credits");
}

async function check(args: string[]) {
  let single: number | undefined;
  let loss: number | undefined;
  const prices: Record<string, number> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--single") single = Number(args[++i]);
    else if (args[i] === "--loss") loss = Number(args[++i]);
    else if (args[i] === "--price") {
      const [sym, val] = String(args[++i]).split("=");
      if (sym && val) prices[sym.toUpperCase()] = Number(val);
    }
  }
  if (single === undefined && loss === undefined && Object.keys(prices).length === 0) {
    console.error("Usage: check --single <pct> --loss <pct> --price BTC=85000 [--price SOL=200]");
    process.exit(1);
  }
  const agent = readJson(join(homedir(), ".t3n", "agent-key.json")) as { apiKey: string; agentDid: string };
  setEnvironment("testnet");
  const version = await getContractVersion(getNodeUrl(), contractName);
  const result = await invoke({
    baseUrl: getNodeUrl(),
    apiKey: agent.apiKey,
    request: {
      contract_id: contractName,
      contract_version: version,
      function_name: "check",
      pii_did: tenantDid,
      input: {
        ...(single !== undefined ? { single_asset_pct_now: single } : {}),
        ...(loss !== undefined ? { daily_loss_pct_now: loss } : {}),
        prices,
      },
    },
  });
  console.log("VaultGate answers (yes/no only — thresholds stay sealed):");
  console.log(JSON.stringify(result, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "status") await status();
else if (cmd === "check") await check(rest);
else {
  console.log("VaultGate v1 CLI\n  status   tenant/agent/contract/balance\n  check    --single <pct> --loss <pct> --price SYM=<price> ...");
  if (cmd) process.exit(1);
}
