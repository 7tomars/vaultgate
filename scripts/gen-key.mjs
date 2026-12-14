/**
 * VaultGate — LOCAL dev key generator for Terminal 3 (one-off, Fase 1).
 *
 * Generates a brand-new secp256k1 keypair used ONLY as this project's T3N
 * developer key. The private key is written to ~/.t3n/dev-key.json
 * (mode 0600, OUTSIDE this repo) and is NEVER printed, logged, or copied
 * anywhere else. This script outputs only the public address.
 *
 * Refuses to overwrite an existing key file.
 */
import { Wallet } from "ethers";
import { eth_get_address } from "@terminal3/t3n-sdk";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = join(homedir(), ".t3n");
const file = join(dir, "dev-key.json");

if (existsSync(file)) {
  console.error(`Key file already exists at ${file} — refusing to overwrite.`);
  process.exit(1);
}

const wallet = Wallet.createRandom();
const privateKey = wallet.privateKey; // 0x-prefixed hex

// Sanity check: the SDK's own address derivation must agree with ethers.
const sdkAddress = eth_get_address(privateKey);
if (sdkAddress.toLowerCase() !== wallet.address.toLowerCase()) {
  console.error("Address mismatch between ethers and SDK eth_get_address — aborting, nothing written.");
  process.exit(1);
}

mkdirSync(dir, { recursive: true, mode: 0o700 });
writeFileSync(
  file,
  JSON.stringify({ privateKey, address: wallet.address, createdAt: new Date().toISOString(), purpose: "vaultgate-t3n-dev" }, null, 2) + "\n",
  { mode: 0o600 },
);

console.log("key file written:", file);
console.log("address:", wallet.address);
