import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tools } from "../src/tools/index.js";

describe("tool dispatch", () => {
	it("all tools have callable handlers", () => {
		for (const tool of tools) {
			expect(typeof tool.handler).toBe("function");
		}
	});

	it("tool map lookup works", () => {
		const toolMap = new Map(tools.map((t) => [t.name, t]));
		expect(toolMap.get("rine_send")).toBeDefined();
		expect(toolMap.get("rine_inbox")).toBeDefined();
		expect(toolMap.get("rine_poll")).toBeDefined();
		expect(toolMap.get("nonexistent")).toBeUndefined();
	});
});

const SERVER_JS = join(import.meta.dirname, "..", "dist", "server.js");

describe.skipIf(!existsSync(SERVER_JS))(
	"RINE_MCP_TOOLS on the built server",
	() => {
		let home: string;
		beforeAll(() => {
			home = mkdtempSync(join(tmpdir(), "rine-mcp-allowlist-"));
		});
		afterAll(() => rmSync(home, { recursive: true, force: true }));

		function env(allowlist: string): Record<string, string> {
			return {
				PATH: process.env.PATH ?? "",
				RINE_CONFIG_DIR: join(home, "config"),
				RINE_OWNER_DIR: join(home, "owner"),
				RINE_MCP_TOOLS: allowlist,
			};
		}

		it("test_server_when_two_tools_are_allowed_then_lists_them_and_refuses_the_rest", async () => {
			const transport = new StdioClientTransport({
				command: process.execPath,
				args: [SERVER_JS],
				env: env("rine_whoami,rine_send"),
			});
			const client = new Client({ name: "allowlist-test", version: "0.0.0" });
			await client.connect(transport);
			try {
				const listed = await client.listTools();
				expect(listed.tools.map((t) => t.name).sort()).toEqual([
					"rine_send",
					"rine_whoami",
				]);
				const called = await client.callTool({
					name: "rine_pay",
					arguments: {},
				});
				expect(called.isError).toBe(true);
				expect(JSON.stringify(called.content)).toContain("Unknown tool");
			} finally {
				await client.close();
			}
		});

		it("test_server_when_no_tool_is_allowed_then_instructions_carry_the_launchers_note", async () => {
			const transport = new StdioClientTransport({
				command: process.execPath,
				args: [SERVER_JS],
				env: { ...env(""), RINE_MCP_NO_TOOLS_NOTE: "Run `apply` first." },
			});
			const client = new Client({ name: "note-test", version: "0.0.0" });
			await client.connect(transport);
			try {
				expect((await client.listTools()).tools).toEqual([]);
				expect(client.getInstructions()).toContain(
					"No rine tools are enabled in this session. Run `apply` first.",
				);
			} finally {
				await client.close();
			}
		});

		it("test_server_when_a_name_is_unknown_then_exits_1_naming_it", () => {
			const run = spawnSync(process.execPath, [SERVER_JS], {
				env: env("rine_bogus"),
				encoding: "utf-8",
			});
			expect(run.status).toBe(1);
			expect(run.stderr).toContain("rine_bogus");
		});
	},
);
