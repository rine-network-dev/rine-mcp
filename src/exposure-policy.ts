import { AGENT_ONLY_ENV, agentOnlyFromEnv } from "@rine-network/core";
import { MCP_ADMIN_ENV, mcpAdminFromEnv } from "./consent-env.js";

type Env = Readonly<Record<string, string | undefined>>;

/** Which tools a server may expose, and the variable that narrowed them when it did. */
export type ExposurePolicy =
	| { agentTierOnly: false }
	| { agentTierOnly: true; because: string };

export const OPEN_EXPOSURE: ExposurePolicy = { agentTierOnly: false };

/**
 * The exposure the environment asks for: `RINE_AGENT_ONLY` and `RINE_MCP_ADMIN=0`
 * each leave only the Agent-tier tools. Both are parsed, so a typo in either throws.
 */
export function exposurePolicyFromEnv(env: Env = process.env): ExposurePolicy {
	const agentOnly = agentOnlyFromEnv(env);
	const admin = mcpAdminFromEnv(env);
	if (agentOnly) return { agentTierOnly: true, because: AGENT_ONLY_ENV };
	if (!admin) return { agentTierOnly: true, because: MCP_ADMIN_ENV };
	return OPEN_EXPOSURE;
}
