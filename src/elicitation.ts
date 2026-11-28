import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { ToolContext } from "./tools/types.js";

/** The slice of the MCP server an elicitation needs. */
type Elicitor = Pick<Server, "elicitInput" | "getClientCapabilities">;

/**
 * {@link ToolContext.elicit} for a connected client, or `undefined` when the client
 * did not declare the `elicitation` capability. Call it after initialize: before that
 * the capabilities are not known.
 */
export function elicitFor(server: Elicitor): ToolContext["elicit"] {
	if (server.getClientCapabilities()?.elicitation === undefined)
		return undefined;
	return async (message) => {
		const answer = await server.elicitInput({
			message,
			requestedSchema: { type: "object", properties: {} },
		});
		return answer.action === "accept";
	};
}
