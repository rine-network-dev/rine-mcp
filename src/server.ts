#!/usr/bin/env node

import { createRequire } from "node:module";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { ConsentEnvError } from "@rine-network/core";
import { confirmClassesFor, validateConsentEnv } from "./confirm-classes.js";
import { createServerContext } from "./context.js";
import { elicitFor } from "./elicitation.js";
import {
	type ExposurePolicy,
	exposurePolicyFromEnv,
} from "./exposure-policy.js";
import { identityBanner } from "./identity-banner.js";
import { instructionsFor } from "./instructions.js";
import {
	NO_TOOLS_NOTE_ENV,
	TOOLS_ENV,
	ToolSelectionError,
	selectTools,
} from "./tool-allowlist.js";
import { listedTools } from "./tool-annotations.js";
import { toolErrorMessage } from "./tool-error.js";
import { tools } from "./tools/index.js";

const require = createRequire(import.meta.url);
const { version: SERVER_VERSION } = require("../package.json");
const SERVER_NAME = "rine";

// ---------------------------------------------------------------------------
// Bootstrap: tool selection (before any config or key is read), config, HTTP
// client, tool context
// ---------------------------------------------------------------------------

function exposeTools(): {
	tools: readonly (typeof tools)[number][];
	policy: ExposurePolicy;
} {
	try {
		validateConsentEnv();
		const policy = exposurePolicyFromEnv();
		return {
			tools: selectTools(tools, process.env[TOOLS_ENV], policy),
			policy,
		};
	} catch (err) {
		if (
			!(err instanceof ToolSelectionError || err instanceof ConsentEnvError)
		) {
			throw err;
		}
		console.error(`Fatal: ${err.message}`);
		process.exit(1);
	}
}

const { tools: exposed, policy } = exposeTools();

const {
	ctx: toolCtx,
	sweepEscrowAtStart,
	oversight,
} = createServerContext(policy);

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
	tools: listedTools(
		exposed,
		confirmClassesFor(process.env, {
			oversight: await oversight(),
			elicitation: toolCtx.elicit !== undefined,
		}),
	),
}));

server.oninitialized = () => {
	toolCtx.elicit = elicitFor(server);
};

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
		return {
			content: [{ type: "text", text: toolErrorMessage(err) }],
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
	for (const line of identityBanner(toolCtx)) console.error(line);
	sweepEscrowAtStart();
	console.error(
		`${SERVER_NAME} MCP server v${SERVER_VERSION} running on stdio`,
	);
}

main().catch((err) => {
	console.error("Fatal:", err);
	process.exit(1);
});
