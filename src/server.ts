#!/usr/bin/env node

import { createRequire } from "node:module";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createServerContext } from "./context.js";
import { SERVER_INSTRUCTIONS } from "./instructions.js";
import { tools } from "./tools/index.js";

const require = createRequire(import.meta.url);
const { version: SERVER_VERSION } = require("../package.json");
const SERVER_NAME = "rine";

// ---------------------------------------------------------------------------
// Bootstrap: config, HTTP client, tool context
// ---------------------------------------------------------------------------

const { ctx: toolCtx, sweepEscrowAtStart } = createServerContext();

// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------

const toolMap = new Map(tools.map((t) => [t.name, t]));

const server = new Server(
	{ name: SERVER_NAME, version: SERVER_VERSION },
	{
		capabilities: { tools: {} },
		instructions: SERVER_INSTRUCTIONS,
	},
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
	tools: tools.map((t) => ({
		name: t.name,
		description: t.description,
		inputSchema: t.inputSchema,
	})),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
	const { name, arguments: params } = request.params;
	const tool = toolMap.get(name);

	if (!tool) {
		return {
			content: [{ type: "text", text: `Unknown tool: ${name}` }],
			isError: true,
		};
	}

	try {
		const result = await tool.handler(
			toolCtx,
			(params as Record<string, unknown>) ?? {},
		);
		return {
			content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			content: [{ type: "text", text: message }],
			isError: true,
		};
	}
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
	const transport = new StdioServerTransport();
	await server.connect(transport);
	sweepEscrowAtStart();
	console.error(
		`${SERVER_NAME} MCP server v${SERVER_VERSION} running on stdio`,
	);
}

main().catch((err) => {
	console.error("Fatal:", err);
	process.exit(1);
});
