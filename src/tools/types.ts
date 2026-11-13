import type { HttpClient, OperatorPin } from "@rine-network/core";

export interface ToolContext {
	client: HttpClient;
	/** The runtime dir: agent keys, branch key files and the runtime profile. */
	configDir: string;
	/** The owner dir: `root.key` and the recovery phrase. Never read by a tool that acts as an agent. */
	ownerDir: string;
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
}
