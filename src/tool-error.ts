import { AdminTierUnavailableError } from "@rine-network/core";

/**
 * What this server says when a call needs the org or a branch and the server
 * signs only as its own agent (`RINE_AGENT_ONLY=1` or `RINE_MCP_ADMIN=0`): a
 * sibling `agent` argument, or any org-level change.
 */
export const ADMIN_REFUSAL =
	"This server signs only as its own agent (RINE_AGENT_ONLY or RINE_MCP_ADMIN=0), so it cannot act as " +
	"another agent or make an org-level change. Use the rine CLI from a directory that holds the org's " +
	"custody (for example `rine --as <agent> ...`).";

/** What this server says when it signs only as an agent and its config dir holds none. */
export const NO_AGENT_REFUSAL =
	"This server signs only as an agent (RINE_AGENT_ONLY or RINE_MCP_ADMIN=0) and this config dir holds " +
	"none. Create or bind one with the rine CLI (rine identity new, rine identity bind), then restart the server.";

/**
 * The text a failed tool call returns: the error's own message, except an admin-tier
 * refusal that names no sibling agent, which says what this server's switches are.
 */
export function toolErrorMessage(err: unknown): string {
	if (err instanceof AdminTierUnavailableError && err.ownAgent === undefined) return ADMIN_REFUSAL;
	return err instanceof Error ? err.message : String(err);
}
