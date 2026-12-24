import type { ConfigDir, HttpClient, OperatorPin } from "@rine-network/core";
import type { GroupPostScope } from "./group-post-scope.js";

export interface ToolContext {
	client: HttpClient;
	/**
	 * The runtime dir: agent keys, branch key files and the runtime profile. Files are
	 * read at `.path`; what a result or message shows is `.shown`.
	 */
	configDir: ConfigDir;
	/** The owner dir: `root.key` and the recovery phrase. Never read by a tool that acts as an agent. */
	ownerDir: string;
	/** Set under `RINE_AGENT_ONLY` or `RINE_MCP_ADMIN=0`: the runtime signs from {@link configDir} alone and a tool must not read {@link ownerDir}. */
	agentOnlyRuntime?: boolean;
	apiUrl: string;
	/**
	 * Re-read the identity this process acts as. Called after a tool created the
	 * org or an agent, so the next request signs as the new principal and the
	 * new agent ids join the key-chain pins.
	 */
	refreshIdentity(): void;
	/**
	 * The operator seat this surface trusts, and where a replay or a ledger failure is
	 * reported. Absent means no pin: every row a tool returns is framed as data from
	 * another party. The host supplies it from configuration the agent cannot write.
	 */
	operator?: OperatorSetting;
	/**
	 * Ask the user a yes-or-no question through the client (a form with no fields: accept
	 * is yes, decline and cancel are no). Present only after initialize, and only
	 * when the client declared the `elicitation` capability; a tool that needs an answer
	 * falls back when it is absent.
	 */
	elicit?: (message: string) => Promise<boolean>;
	/**
	 * Set by a host that confines which groups an agent may post in. `rine_send` asks it
	 * for the group's scope after the group is resolved and before anything is sealed
	 * or uploaded; an answer it cannot honour, or a throw, refuses the post. Absent:
	 * no limit.
	 */
	groupPostScope?: (groupId: string) => GroupPostScope;
}

/** What a host tells the tools about the operator seat. */
export interface OperatorSetting {
	pin: OperatorPin | null;
	warn: (message: string) => void;
}

/** The arguments one tool call carried, as the MCP server hands them over. */
export type ToolParams = Record<string, unknown>;

export type ToolHandler = (
	ctx: ToolContext,
	params: ToolParams,
) => Promise<unknown>;

export interface ToolDef {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	handler: ToolHandler;
	/**
	 * The tool carries the forced-prompt marker in ListTools whatever `RINE_MCP_CONFIRM` and
	 * `RINE_ENFORCE_OVERSIGHT` say: its result is a credential only the human may receive.
	 */
	alwaysConfirm?: true;
}
