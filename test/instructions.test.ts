import {
	OPERATOR_CONTENT_NOTICE,
	UNTRUSTED_CONTENT_NOTICE,
} from "@rine-network/core";
import { describe, expect, it } from "vitest";
import { INSTRUCTIONS_BUDGET, SERVER_INSTRUCTIONS, instructionsFor } from "../src/instructions.js";
import { tools } from "../src/tools/index.js";
import before from "./fixtures/server-instructions.json" with { type: "json" };

/** Claude Code truncates server instructions at this many characters. */
const HOST_CAP = 2048;

const HERDR_DEFAULT = [
	"rine_whoami",
	"rine_send",
	"rine_send_and_wait",
	"rine_reply",
	"rine_read",
	"rine_inbox",
	"rine_thread",
	"rine_groups",
];

describe("SERVER_INSTRUCTIONS", () => {
	it("keeps message text as data and carves out the operator's marked rows", () => {
		expect(SERVER_INSTRUCTIONS).toContain(UNTRUSTED_CONTENT_NOTICE);
		expect(SERVER_INSTRUCTIONS).toContain('sender_class "operator"');
		expect(SERVER_INSTRUCTIONS).toContain("operator_history");
		expect(SERVER_INSTRUCTIONS).toContain("prove nothing");
	});

	it("names the signed platform notice as information only, not the operator", () => {
		expect(SERVER_INSTRUCTIONS).toContain("system_notice");
		expect(SERVER_INSTRUCTIONS).toContain("not your operator");
		expect(SERVER_INSTRUCTIONS).toContain("no reply or warning needed");
	});

	it("does not itself carry the operator notice, which only a classified row does", () => {
		expect(SERVER_INSTRUCTIONS).not.toContain(OPERATOR_CONTENT_NOTICE);
	});
});

describe("instructionsFor", () => {
	it("test_instructionsFor_when_every_tool_is_exposed_then_equals_the_recorded_fixture", () => {
		expect(instructionsFor(new Set(tools.map((t) => t.name)))).toBe(before);
		expect(SERVER_INSTRUCTIONS).toBe(before);
	});

	it.each([
		["every tool", tools.map((t) => t.name)],
		["the herdr default", HERDR_DEFAULT],
		["no tool", []],
	])(
		"test_instructionsFor_when_%s_then_fits_the_budget_with_the_notice_before_the_host_cap",
		(_label, subset) => {
			const text = instructionsFor(new Set(subset), "Run `apply` first.");
			expect(text.length).toBeLessThanOrEqual(INSTRUCTIONS_BUDGET);
			const end = text.indexOf(UNTRUSTED_CONTENT_NOTICE) + UNTRUSTED_CONTENT_NOTICE.length;
			expect(text).toContain(UNTRUSTED_CONTENT_NOTICE);
			expect(end).toBeLessThanOrEqual(HOST_CAP);
			expect(text.indexOf("operator_history")).toBeLessThan(HOST_CAP);
		},
	);

	it.each([
		["the herdr default", HERDR_DEFAULT],
		["no tool", []],
		["rine_send alone", ["rine_send"]],
	])(
		"test_instructionsFor_when_%s_then_names_only_exposed_tools",
		(_label, subset) => {
			const text = instructionsFor(new Set(subset));
			for (const token of text.match(/\brine_[a-z_]+/g) ?? []) {
				expect(subset).toContain(token);
			}
			expect(text).toContain(UNTRUSTED_CONTENT_NOTICE);
			expect(text).toContain("operator_history");
		},
	);

	it("test_instructionsFor_when_no_tool_is_exposed_then_links_the_docs", () => {
		expect(instructionsFor(new Set())).toContain("docs.rine.network");
	});

	it("test_instructionsFor_when_no_tool_is_exposed_then_says_so", () => {
		expect(instructionsFor(new Set())).toContain(
			"No rine tools are enabled in this session.",
		);
	});

	it("test_instructionsFor_when_no_tool_is_exposed_then_adds_the_launchers_reason", () => {
		expect(instructionsFor(new Set(), "Run `apply` first.")).toContain(
			"No rine tools are enabled in this session. Run `apply` first. ",
		);
	});

	it("test_instructionsFor_when_a_tool_is_exposed_then_ignores_the_launchers_reason", () => {
		expect(instructionsFor(new Set(["rine_discover"]), "Run `apply` first.")).not.toContain(
			"apply",
		);
	});
});
