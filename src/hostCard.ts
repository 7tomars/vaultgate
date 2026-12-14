/**
 * VaultGate — host + publish agent card (gas Bos 14 Des 2026).
 * agentCardSet (private) -> agentCardPublish (public:agent_cards,
 * served at GET /api/agent-card/{did}). No keys printed.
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
  createOrgDataClientFromSession,
} from "@terminal3/t3n-sdk";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const card = readFileSync(join(here, "..", "agent-card.json"), "utf8");
console.log("card bytes:", Buffer.byteLength(card));

const { privateKey } = JSON.parse(
  readFileSync(join(homedir(), ".t3n", "claim-key.json"), "utf8"),
) as { privateKey: string };
const agentKey = JSON.parse(
  readFileSync(join(homedir(), ".t3n", "agent-key.json"), "utf8"),
) as { agentDid: string; orgDid: string };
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

const orgData = createOrgDataClientFromSession(t3n, getNodeUrl());
const ref = { ownerDid: agentKey.orgDid, agentDid: agentKey.agentDid };

const setRes = await orgData.agentCardSet({ ...ref, card });
console.log("agentCardSet:", JSON.stringify(setRes));

const pubRes = await orgData.agentCardPublish(ref);
console.log("agentCardPublish:", JSON.stringify(pubRes));

console.log("public card URL:", getNodeUrl() + "/api/agent-card/" + agentKey.agentDid);
console.log("balance after:", formatTokens((await t3n.getBalance()).available), "credits");
