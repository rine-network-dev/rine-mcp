// entrypoint-smoke: bin:@rine-network/mcp:rine-mcp
//
// The shipped `rine-mcp` binary, started as an MCP client starts it: bin/rine-mcp.js over the
// built dist (ci.sh builds before it runs vitest), default environment, no allow-list. It must
// complete the handshake, list its tools and answer a call against a local server, with nothing
// on stderr. The server takes no flags, so there is no --help lane.
// scripts/check-entrypoint-smoke.py requires this declaration for every bin.
import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { FIXTURE_ORG_ID, seedAgentRuntime } from "@rine-network/core/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const BIN = join(import.meta.dirname, "..", "bin", "rine-mcp.js");
const AGENT = {
	id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
	name: "bot",
	handle: "bot@acme.rine.network",
	human_oversight: true,
};

let server: Server;
let home: string;
let apiUrl: string;

beforeAll(async () => {
	home = mkdtempSync(join(tmpdir(), "rine-mcp-entrypoint-"));
	seedAgentRuntime(join(home, "config"), AGENT.id);
	server = createServer((req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url === "/whoami") {
			res.end(
				JSON.stringify({
					org: {
						id: FIXTURE_ORG_ID,
						name: "Acme",
						slug: "acme",
						trust_tier: 1,
					},
					principal: {},
					agents: [AGENT],
				}),
			);
			return;
		}
		if (req.url?.startsWith("/agents")) {
			res.end(JSON.stringify({ items: [AGENT], total: 1 }));
			return;
		}
		res.statusCode = 404;
		res.end("{}");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
	await new Promise((done) => server.close(done));
	rmSync(home, { recursive: true, force: true });
});

describe("rine-mcp binary", () => {
	it("started with no flags lists its tools and answers a call", async () => {
		const transport = new StdioClientTransport({
			command: process.execPath,
			args: [BIN],
			stderr: "pipe",
			env: {
				PATH: process.env.PATH ?? "",
				RINE_API_URL: apiUrl,
				RINE_TOKEN: "test-token",
				RINE_CONFIG_DIR: join(home, "config"),
				RINE_OWNER_DIR: join(home, "owner"),
			},
		});
		let stderr = "";
		transport.stderr?.on("data", (chunk) => {
			stderr += chunk;
		});
		const client = new Client({ name: "entrypoint-smoke", version: "0.0.0" });
		await client.connect(transport);
		try {
			const listed = await client.listTools();
			expect(listed.tools.map((t) => t.name)).toContain("rine_whoami");
			const called = await client.callTool({
				name: "rine_whoami",
				arguments: {},
			});
			expect(called.isError).toBeFalsy();
			expect(JSON.stringify(called.content)).toContain("Acme");
		} finally {
			await client.close();
		}
		expect(stderr).not.toMatch(/Fatal|Error|Traceback/);
	});
});
