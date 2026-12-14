/**
 * VaultGate — agent card helper (ERC-8004, hosted by T3N).
 * Source: https://docs.terminal3.io/developers/agents/register-agent.md
 *
 * Rules from the docs:
 *  - Card is a single JSON object, at most 16 KiB when hosted by T3N.
 *  - DID comes from the network (`t3n whoami` / authenticate()) — never derived.
 *  - Official flow: `t3n agent create-card --did "$AGENT_DID"`, edit the card,
 *    then `t3n agent host-card --file agent-card.json --env testnet`.
 * This script only validates the local draft — it publishes nothing.
 */
import { readFile } from "node:fs/promises";

const MAX_CARD_BYTES = 16 * 1024; // 16 KiB T3N hosting limit
const DID_RE = /^did:t3n:[0-9a-f]{40}$/;

const path = process.argv[2] ?? "examples/agent-card.example.json";
const raw = await readFile(path, "utf8");
const bytes = Buffer.byteLength(raw, "utf8");
const card = JSON.parse(raw) as {
  name?: string;
  description?: string;
  services?: Array<{ name: string; endpoint: string; version: string }>;
  supportedTrust?: string[];
};

const problems: string[] = [];
if (bytes > MAX_CARD_BYTES) problems.push(`card is ${bytes} bytes, over the 16 KiB limit`);
if (!card.name) problems.push("missing name");
if (!card.description || card.description.includes("REPLACE")) problems.push("description still a placeholder");
for (const svc of card.services ?? []) {
  if (svc.name === "DID" && !DID_RE.test(svc.endpoint)) {
    problems.push(`DID service endpoint is not a real did:t3n:<40 hex>: ${svc.endpoint}`);
  }
  if ((svc.name === "A2A" || svc.name === "MCP") && svc.endpoint.includes("example")) {
    problems.push(`${svc.name} endpoint still points at an example domain — set the real endpoint or remove the service`);
  }
}

console.log(`Card: ${path} (${bytes} / ${MAX_CARD_BYTES} bytes)`);
if (problems.length) {
  console.log("Not ready to host yet:");
  for (const p of problems) console.log(" -", p);
  console.log("Expected at scaffold stage — real DID/endpoints arrive in Fase 5.");
} else {
  console.log("Card shape OK. Publish later with: t3n agent host-card --file agent-card.json --env testnet");
}
