/**
 * VaultGate — org + agent setup (Jalur B, 14 Des 2026).
 * Guarded: aborts if agent key file already exists; reuses existing org.
 * Agent apiKey is written straight to ~/.t3n/agent-key.json (0600, outside
 * repo) and NEVER printed.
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
} from "@terminal3/t3n-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const claimKeyFile = join(homedir(), ".t3n", "claim-key.json");
const agentKeyFile = join(homedir(), ".t3n", "agent-key.json");
if (existsSync(agentKeyFile)) {
  console.error("agent-key.json already exists — agent already created. Aborting to avoid duplicates.");
  process.exit(1);
}
const { privateKey } = JSON.parse(readFileSync(claimKeyFile, "utf8")) as { privateKey: string };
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

const orgs = await t3n.myOrgs();
let orgDid: string;
if (orgs.length > 0) {
  orgDid = orgs[0].value;
  console.log("reusing existing org:", orgDid, "(total orgs:", orgs.length + ")");
} else {
  const org = await t3n.createOrganisation("VaultGate");
  orgDid = org.value;
  console.log("created org:", orgDid);
}

const agent = await t3n.createAgent(orgDid, "VaultGate Checker");
const agentDid = agent.agentDid.value;
writeFileSync(
  agentKeyFile,
  JSON.stringify(
    {
      apiKey: agent.apiKey,
      keyId: agent.keyId,
      agentDid,
      orgDid,
      tenantDid: did.value,
      purpose: "VaultGate Checker agent key (shown once at creation, captured in-code)",
      createdAt: new Date().toISOString(),
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log("created agent:", agentDid);
console.log("agent key saved to ~/.t3n/agent-key.json (0600, not printed)");

await t3n.fundAgent(agentDid, toBaseUnits(500));
console.log("funded agent with 500 credits");
console.log("tenant balance after:", formatTokens((await t3n.getBalance()).available), "credits");
console.log("STATE orgDid=" + orgDid + " agentDid=" + agentDid);
