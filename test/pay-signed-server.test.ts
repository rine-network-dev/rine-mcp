import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ConsentEnvError } from "@rine-network/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	ConfirmClass,
	OversightState,
	confirmClassesFor,
} from "../src/confirm-classes.js";

const SIGNED = { RINE_SPEND_POLICY: "signed" };
const NOT_REQUIRED = { oversight: OversightState.NotRequired };

describe("the money marker under RINE_SPEND_POLICY=signed", () => {
	it("test_confirmClassesFor_when_the_policy_must_be_signed_and_the_client_cannot_ask_then_money_is_marked", () => {
		expect(confirmClassesFor(SIGNED, NOT_REQUIRED)).toEqual(
			new Set([ConfirmClass.Money]),
		);
	});

	it("test_confirmClassesFor_when_the_client_can_ask_then_rine_pay_asks_itself_and_nothing_is_marked", () => {
		expect(
			confirmClassesFor(SIGNED, { ...NOT_REQUIRED, elicitation: true }).size,
		).toBe(0);
	});

	it("test_confirmClassesFor_when_the_policy_mode_is_unset_then_nothing_is_marked", () => {
		expect(confirmClassesFor({}, NOT_REQUIRED).size).toBe(0);
		expect(
			confirmClassesFor({ RINE_SPEND_POLICY: "0" }, NOT_REQUIRED).size,
		).toBe(0);
	});

	it("test_confirmClassesFor_when_the_policy_mode_is_not_known_then_it_throws_naming_it", () => {
		expect(() =>
			confirmClassesFor({ RINE_SPEND_POLICY: "strict" }, NOT_REQUIRED),
		).toThrow(ConsentEnvError);
	});
});

const SERVER_JS = join(import.meta.dirname, "..", "dist", "server.js");
const MARKER = "anthropic/requiresUserInteraction";

describe.skipIf(!existsSync(SERVER_JS))(
	"RINE_SPEND_POLICY=signed on the built server",
	() => {
		let home: string;
		beforeAll(() => {
			home = mkdtempSync(join(tmpdir(), "rine-mcp-pay-signed-"));
		});
		afterAll(() => rmSync(home, { recursive: true, force: true }));

		const env = (extra: Record<string, string>): Record<string, string> => ({
			PATH: process.env.PATH ?? "",
			RINE_CONFIG_DIR: join(home, "config"),
			RINE_OWNER_DIR: join(home, "owner"),
			...extra,
		});

		async function rinePay(
			extra: Record<string, string>,
			capabilities: Record<string, object> = {},
		) {
			const client = new Client(
				{ name: "pay-test", version: "0.0.0" },
				{ capabilities },
			);
			await client.connect(
				new StdioClientTransport({
					command: process.execPath,
					args: [SERVER_JS],
					env: env(extra),
				}),
			);
			try {
				const tools = (await client.listTools()).tools;
				const tool = tools.find((t) => t.name === "rine_pay");
				if (tool === undefined) throw new Error("rine_pay is not listed");
				return tool;
			} finally {
				await client.close();
			}
		}

		const argNames = (tool: { inputSchema: { properties?: object } }) =>
			Object.keys(tool.inputSchema.properties ?? {}).sort();

		it("test_server_when_nothing_is_set_then_rine_pay_offers_auto_pay_and_allow_repay_and_is_not_marked", async () => {
			const tool = await rinePay({});

			expect(argNames(tool)).toEqual([
				"allow_repay",
				"auto_pay",
				"emit_marker",
				"message_id",
			]);
			expect(tool._meta?.[MARKER]).toBeUndefined();
		});

		it("test_server_when_the_policy_must_be_signed_and_the_client_cannot_ask_then_rine_pay_is_marked_without_the_policy_arguments", async () => {
			const tool = await rinePay(SIGNED);

			expect(argNames(tool)).toEqual(["emit_marker", "message_id"]);
			expect(tool._meta?.[MARKER]).toBe(true);
		});

		it("test_server_when_the_policy_must_be_signed_and_the_client_can_ask_then_rine_pay_is_not_marked", async () => {
			const tool = await rinePay(SIGNED, { elicitation: {} });

			expect(argNames(tool)).toEqual(["emit_marker", "message_id"]);
			expect(tool._meta?.[MARKER]).toBeUndefined();
		});

		it("test_server_when_the_policy_mode_is_not_known_then_it_exits_1_naming_the_value", () => {
			const run = spawnSync(process.execPath, [SERVER_JS], {
				env: env({ RINE_SPEND_POLICY: "strict" }),
				encoding: "utf-8",
			});

			expect(run.status).toBe(1);
			expect(run.stderr).toContain("strict");
		});
	},
);
