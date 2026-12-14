/**
 * VaultGate — auth-only probe (Fase 1–2, Terminal 3).
 *
 * Loads the CLAIM key (Jalur B) from ~/.t3n/claim-key.json (outside the repo) into
 * this process only, then runs the official quickstart auth flow:
 * setEnvironment("testnet") → resolveTrustAnchor → handshake → authenticate.
 * Prints the tenant DID (read back from authenticate(), never derived) and
 * the tenant balance via getBalance(). Creates NOTHING: no org, no agent.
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
} from "@terminal3/t3n-sdk";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const keyFile = join(homedir(), ".t3n", "claim-key.json");
const { privateKey } = JSON.parse(readFileSync(keyFile, "utf8")) as { privateKey: string };
if (!privateKey) {
  console.error("No privateKey field in", keyFile);
  process.exit(1);
}
// Key stays in this process's memory / env only — never printed, never written elsewhere.
process.env.T3N_API_KEY = privateKey;

const env = "testnet" as const;
setEnvironment(env);

const address = eth_get_address(privateKey);
console.log("address:", address);
console.log("node url:", getNodeUrl());

const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor(env),
  wasmComponent: await loadWasmComponent(),
  handlers: {
    EthSign: metamask_sign(address, undefined, privateKey),
  },
});

await t3n.handshake();
console.log("handshake: OK");

const did = await t3n.authenticate(createEthAuthInput(address));
console.log("authenticate: OK");
console.log("tenant DID:", did.value);

const balance = await t3n.getBalance();
console.log("balance available:", formatTokens(balance.available), "credits (base units:", balance.available + ")");
console.log("balance reserved:", formatTokens(balance.reserved), "credits");
console.log("credit_exhausted:", balance.credit_exhausted);

const orgs = await t3n.myOrgs();
console.log("myOrgs count:", orgs.length);
console.log("Done. Nothing was created.");
