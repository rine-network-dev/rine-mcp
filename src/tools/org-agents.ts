import { AGENT_ONLY_LIST_NOTICE, orgRosterClient } from "@rine-network/core";
import type { ToolContext } from "./types.js";

/**
 * The agents a tool shows as the org's: the whole org when the runtime holds the admin
 * credential, else the acting agent alone, with a note saying so.
 */
export async function listOrgAgents(
	ctx: ToolContext,
): Promise<{ agents: unknown; agents_note?: string }> {
	const agentOnly = ctx.agentOnlyRuntime === true;
	const agents = await orgRosterClient(ctx.client, agentOnly).get("/agents");
	return agentOnly ? { agents, agents_note: AGENT_ONLY_LIST_NOTICE } : { agents };
}
