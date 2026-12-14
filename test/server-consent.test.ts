import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SERVER_JS = join(import.meta.dirname, "..", "dist", "server.js");
const MARKER = "anthropic/requiresUserInteraction";

describe.skipIf(!existsSync(SERVER_JS))(
	"the consent switches on the built server",
	() => {
		let home: string;
		beforeAll(() => {
			home = mkdtempSync(join(tmpdir(), "rine-mcp-consent-"));
		});
		afterAll(() => rmSync(home, { recursive: true, force: true }));

		const env = (
			extra: Record<string, string> = {},
		): Record<string, string> => ({
			PATH: process.env.PATH ?? "",
			RINE_CONFIG_DIR: join(home, "config"),
			RINE_OWNER_DIR: join(home, "owner"),
			...extra,
		});

		async function listTools(extra: Record<string, string> = {}) {
			const client = new Client({ name: "consent-test", version: "0.0.0" });
			await client.connect(
				new StdioClientTransport({
					command: process.execPath,
					args: [SERVER_JS],
					env: env(extra),
				}),
			);
			try {
				return (await client.listTools()).tools;
			} finally {
				await client.close();
			}
		}

		const marked = (
			tools: { name: string; _meta?: Record<string, unknown> }[],
		) => tools.filter((t) => t._meta?.[MARKER] === true).map((t) => t.name);

		it("test_server_when_nothing_is_set_then_every_tool_is_listed_with_hints_and_only_the_sign_in_link_tool_is_marked", async () => {
			const tools = await listTools();

			expect(tools.map((t) => t.name)).toContain("rine_onboard");
			expect(tools.map((t) => t.name)).toContain("rine_agent_create");
			expect(tools.every((t) => t.annotations !== undefined)).toBe(true);
			expect(marked(tools)).toEqual(["rine_fleet_connect"]);
			expect(tools.find((t) => t.name === "rine_inbox")?.annotations).toEqual({
				readOnlyHint: true,
			});
		});

		it("test_server_when_a_confirm_class_is_set_then_only_its_tools_are_marked", async () => {
			const tools = await listTools({ RINE_MCP_CONFIRM: "money" });

			expect(marked(tools)).toContain("rine_pay");
			expect(marked(tools)).not.toContain("rine_send");
		});

		it("test_server_when_oversight_is_enforced_and_unreadable_then_outward_and_irreversible_are_marked", async () => {
			const tools = await listTools({ RINE_ENFORCE_OVERSIGHT: "1" });

			expect(marked(tools).length).toBeGreaterThan(0);
			expect(marked(tools)).not.toContain("rine_inbox");
		});

		it.each(["RINE_AGENT_ONLY=1", "RINE_MCP_ADMIN=0"])(
			"test_server_when_%s_then_the_admin_tools_are_not_listed",
			async (setting) => {
				const [name, value] = setting.split("=") as [string, string];
				const names = (await listTools({ [name]: value })).map((t) => t.name);

				expect(names).not.toContain("rine_onboard");
				expect(names).not.toContain("rine_agent_create");
				expect(names).toContain("rine_send");
			},
		);

		it.each([
			[
				{ RINE_AGENT_ONLY: "1", RINE_MCP_TOOLS: "rine_onboard" },
				"rine_onboard",
			],
			[
				{ RINE_MCP_ADMIN: "0", RINE_MCP_TOOLS: "rine_send,rine_onboard" },
				"rine_onboard",
			],
			[{ RINE_MCP_CONFIRM: "everything" }, "everything"],
			[{ RINE_MCP_ADMIN: "perhaps" }, "perhaps"],
			[{ RINE_AGENT_ONLY: "yes" }, "yes"],
			[{ RINE_ENFORCE_OVERSIGHT: "sometimes" }, "sometimes"],
		])(
			"test_server_when_misconfigured_%j_then_exits_1_naming_the_value",
			(extra, named) => {
				const run = spawnSync(process.execPath, [SERVER_JS], {
					env: env(extra),
					encoding: "utf-8",
				});

				expect(run.status).toBe(1);
				expect(run.stderr).toContain(named);
			},
		);
	},
);
