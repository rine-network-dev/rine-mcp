#!/usr/bin/env node

import { createRequire } from "node:module";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createServerContext } from "./context.js";
import { instructionsFor } from "./instructions.js";
import {
	NO_TOOLS_NOTE_ENV,
	TOOLS_ENV,
	UnknownToolError,
	selectTools,
} from "./tool-allowlist.js";
import { tools } from "./tools/index.js";

const require = createRequire(import.meta.url);
const { version: SERVER_VERSION } = require("../package.json");
const SERVER_NAME = "rine";

// ---------------------------------------------------------------------------
// Bootstrap: tool selection (before any config or key is read), config, HTTP
// client, tool context
// ---------------------------------------------------------------------------

function exposeTools(): readonly (typeof tools)[number][] {
	try {
		return selectTools(tools, process.env[TOOLS_ENV]);
	} catch (err) {
		if (!(err instanceof UnknownToolError)) throw err;
		console.error(`Fatal: ${err.message}`);
		process.exit(1);
	}
}

const exposed = exposeTools();

const { ctx: toolCtx, sweepEscrowAtStart } = createServerContext();

// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------

const toolMap = new Map(exposed.map((t) => [t.name, t]));

const server = new Server(
	{ name: SERVER_NAME, version: SERVER_VERSION },
	{
		capabilities: { tools: {} },
		instructions: instructionsFor(
			new Set(exposed.map((t) => t.name)),
			process.env[NO_TOOLS_NOTE_ENV]?.trim(),
		),
	},
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
	tools: exposed.map((t) => ({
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
