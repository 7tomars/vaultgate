/**
 * VaultGate — store / grant / check pattern (official vault walkthrough).
 * Source: https://docs.terminal3.io/developers/adk/get-started/walkthrough/invoke-contract.md
 *
 * Roles:
 *  - USER (data owner): `store` seals their private risk profile in the vault.
 *    A self call needs no grant. Only the contract can read it, and it only
 *    ever answers yes/no.
 *  - USER grants the AGENT exactly one function: `check`. Not `store`, not
 *    `forget`, no scopes, no outbound hosts. Grants expire after 90 days.
 *  - AGENT: never opens a session. It calls `invoke()` with its OWN api key,
 *    naming the user in `pii_did`, and receives yes/no answers per rule.
 *    The agent is billed for the call from its own (funded) balance.
 *
 * DEFAULT IS DRY-RUN. Nothing touches the network unless you pass one of:
 *   --store   (as user, needs T3N_API_KEY + authenticated session wiring)
 *   --grant   (as user)
 *   --check   (as agent, needs AGENT_API_KEY)
 * The session bootstrap is shared with quickstart.ts — merge both files
 * following the docs walkthrough before running live. This scaffold keeps
 * the three operations separate so each can be reviewed on its own.
 */
import { getContractVersion, getNodeUrl, fanOutGrant, invoke, type BoundGrant } from "@terminal3/t3n-sdk";

// Placeholder contract name — replaced by the real z-namespace contract id
// after the Rust->WASM vault contract is registered (Fase 3).
export const VAULT_CONTRACT_PLACEHOLDER = "z:<tid>:vaultgate";

export interface PrivateRiskProfile {
  /** Max exposure to a single asset, percent of portfolio. PRIVATE — sealed. */
  maxSingleAssetPct: number;
  /** Daily loss floor, percent. PRIVATE — sealed. */
  dailyLossFloorPct: number;
  /** Watchlist alert thresholds (symbol -> price). PRIVATE — sealed. */
  watchlistAlertBelow: Record<string, number>;
  riskTier: "conservative" | "balanced" | "aggressive";
}

export interface CheckRules {
  /** Public market facts the agent supplies; thresholds stay sealed. */
  singleAssetPctNow?: number;
  dailyLossPctNow?: number;
  watchlistPricesNow?: Record<string, number>;
}

export interface CheckAnswers {
  answers: Record<string, boolean>;
}

/** Build the grant object: agent gets `check` on the vault contract ONLY. */
export function buildCheckOnlyGrant(agentDid: string, contractId: string) {
  return fanOutGrant<BoundGrant>(
    {
      grantee: agentDid,
      contract_id: contractId,
      scopes: [], // vault reads only its own map — no profile paths
      allowed_hosts: [], // vault makes no outbound calls
    },
    ["check"], // one function; store and forget stay off-limits
  );
}

/**
 * Agent-side check. Uses AGENT_API_KEY (the agent's own credential) —
 * never the developer T3N_API_KEY.
 */
export async function agentCheck(params: {
  contractId: string;
  userDid: string;
  rules: CheckRules;
}): Promise<CheckAnswers> {
  const agentApiKey = process.env.AGENT_API_KEY;
  if (!agentApiKey) throw new Error("AGENT_API_KEY not set — the agent cannot call without its own key.");
  const contractVersion = await getContractVersion(getNodeUrl(), params.contractId);
  const result = await invoke({
    baseUrl: getNodeUrl(),
    apiKey: agentApiKey,
    request: {
      contract_id: params.contractId,
      contract_version: contractVersion,
      function_name: "check",
      pii_did: params.userDid, // the user this call acts for
      input: { rules: params.rules },
    },
  });
  // The contract returns yes/no per rule — no raw profile values exist here.
  return result as CheckAnswers;
}

// --- CLI guard ---------------------------------------------------------------
const flag = process.argv[2];
if (!flag) {
  console.log(
    [
      "VaultGate vaultCheck — dry-run (no network call made).",
      "",
      "Live modes (after quickstart session wiring is merged, per docs):",
      "  --store   user seals their PrivateRiskProfile via executeAndDecode({ function_name: 'store' })",
      "  --grant   user calls updateMemberDelegation(buildCheckOnlyGrant(agentDid, contractId))",
      "  --check   agent calls agentCheck(...) and prints yes/no answers only",
      "",
      "Expected negative test: agent attempting 'store' must fail with HTTP 403 (function_not_delegated).",
    ].join("\n"),
  );
} else {
  console.error(
    `Live mode ${flag} is intentionally not wired in the scaffold yet. ` +
      "Merge the authenticated session from quickstart.ts first (Fase 2/3). Nothing was called.",
  );
  process.exit(1);
}
