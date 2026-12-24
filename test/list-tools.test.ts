import {
	ConsentEnvError,
	OpTier,
	Risk,
	operationByMcp,
} from "@rine-network/core";
import { describe, expect, it, vi } from "vitest";
import {
	type ConfirmClass,
	OversightState,
	REQUIRES_USER_INTERACTION_META,
	confirmClassesFor,
} from "../src/confirm-classes.js";
import { elicitFor } from "../src/elicitation.js";
import { annotationsFor, listedTools } from "../src/tool-annotations.js";
import { tools } from "../src/tools/index.js";

const NOT_REQUIRED = { oversight: OversightState.NotRequired };

/** Carries the marker whatever the consent env says (`ToolDef.alwaysConfirm`). */
const ALWAYS_MARKED = "rine_fleet_connect";

const markedIn = (
	listed: typeof tools,
	confirm: ReadonlySet<ConfirmClass>,
) =>
	listedTools(listed, confirm)
		.filter((tool) => tool._meta?.[REQUIRES_USER_INTERACTION_META] === true)
		.map((tool) => tool.name);

const markedAll = (confirm: ReadonlySet<ConfirmClass>) =>
	markedIn(tools, confirm);

/** The tools the consent env marked, over the tools it alone decides for. */
const classTools = tools.filter((tool) => tool.alwaysConfirm !== true);
const marked = (confirm: ReadonlySet<ConfirmClass>) =>
	markedIn(classTools, confirm);

const withRisk = (...risks: Risk[]) =>
	classTools
		.filter((tool) => risks.includes(operationByMcp(tool.name)?.risk as Risk))
		.map((tool) => tool.name);

describe("annotationsFor", () => {
	it.each([
		[Risk.Read, { readOnlyHint: true }],
		[Risk.SelfWrite, { readOnlyHint: false }],
		[Risk.Outward, { openWorldHint: true }],
		[Risk.Money, { openWorldHint: true }],
		[Risk.Irreversible, { destructiveHint: true }],
	])("test_annotationsFor_when_%s_then_its_hint", (risk, hint) => {
		expect(annotationsFor(risk)).toEqual(hint);
	});
});

describe("annotationsFor tier", () => {
	it("test_listedTools_adminTier_destructive", () => {
		expect(annotationsFor(Risk.SelfWrite, OpTier.Admin)).toEqual({
			readOnlyHint: false,
			destructiveHint: true,
		});
		expect(annotationsFor(Risk.Read, OpTier.Reader)).toEqual({
			readOnlyHint: false,
			destructiveHint: true,
		});
	});

	it("test_listedTools_agentTier_keepsRiskHintsOnly", () => {
		expect(annotationsFor(Risk.SelfWrite, OpTier.Agent)).toEqual({ readOnlyHint: false });
	});
});

describe("ListTools tier hints", () => {
	it.each([
		"rine_agent_create",
		"rine_verify_identity",
		"rine_fleet_connect",
	])("test_listedTools_when_%s_is_listed_then_it_is_marked_destructive", (name) => {
		const tool = listedTools(tools, new Set()).find((t) => t.name === name);

		expect(operationByMcp(name)?.tier).toBe(OpTier.Admin);
		expect(tool?.annotations?.destructiveHint).toBe(true);
		expect(tool?.annotations?.readOnlyHint).toBe(false);
	});

	it("test_listedTools_when_listed_then_agent_tier_tools_are_destructive_only_if_irreversible", () => {
		const agentTier = listedTools(tools, new Set()).filter(
			(tool) => operationByMcp(tool.name)?.tier === OpTier.Agent,
		);

		expect(agentTier.length).toBeGreaterThan(0);
		for (const tool of agentTier) {
			const isIrreversible = operationByMcp(tool.name)?.risk === Risk.Irreversible;
			expect({ name: tool.name, destructive: tool.annotations?.destructiveHint === true }).toEqual({
				name: tool.name,
				destructive: isIrreversible,
			});
		}
	});
});

describe("ListTools by default", () => {
	it("test_listedTools_when_nothing_is_set_then_only_the_sign_in_link_tool_carries_the_marker", () => {
		const confirm = confirmClassesFor({}, NOT_REQUIRED);

		expect(markedAll(confirm)).toEqual([ALWAYS_MARKED]);
	});

	it("test_listedTools_when_a_class_that_misses_it_is_named_then_the_sign_in_link_tool_still_carries_the_marker", () => {
		const confirm = confirmClassesFor({ RINE_MCP_CONFIRM: "money" }, NOT_REQUIRED);

		expect(markedAll(confirm)).toContain(ALWAYS_MARKED);
	});

	it.each([
		["rine_inbox", { readOnlyHint: true }],
		["rine_send", { readOnlyHint: false }],
		["rine_pay", { openWorldHint: true }],
		["rine_group_remove", { destructiveHint: true }],
	])("test_listedTools_when_%s_is_listed_then_it_carries_its_risks_hints", (name, hint) => {
		const tool = listedTools(tools, new Set()).find((t) => t.name === name);

		expect(tool?.annotations).toEqual(hint);
	});

	it("test_listedTools_when_listed_then_name_description_and_schema_are_the_tools_own", () => {
		const [first] = listedTools(tools, new Set());

		expect(first).toMatchObject({
			name: tools[0]?.name,
			description: tools[0]?.description,
			inputSchema: tools[0]?.inputSchema,
		});
	});
});

describe("RINE_MCP_CONFIRM", () => {
	it("test_confirmClassesFor_when_a_class_is_named_then_only_its_tools_carry_the_marker", () => {
		const confirm = confirmClassesFor(
			{ RINE_MCP_CONFIRM: "irreversible" },
			NOT_REQUIRED,
		);

		expect(marked(confirm)).toEqual(withRisk(Risk.Irreversible));
		expect(marked(confirm).length).toBeGreaterThan(0);
	});

	it("test_confirmClassesFor_when_admin_then_exactly_the_non_agent_tier_tools_carry_it", () => {
		const confirm = confirmClassesFor(
			{ RINE_MCP_CONFIRM: "admin" },
			NOT_REQUIRED,
		);

		const expected = classTools
			.filter((tool) => operationByMcp(tool.name)?.tier !== OpTier.Agent)
			.map((tool) => tool.name);
		expect(marked(confirm)).toEqual(expected);
		expect(expected.length).toBeGreaterThan(0);
	});

	it("test_confirmClassesFor_when_several_classes_then_their_union", () => {
		const confirm = confirmClassesFor(
			{ RINE_MCP_CONFIRM: "money, outward" },
			NOT_REQUIRED,
		);

		expect(marked(confirm)).toEqual(withRisk(Risk.Money, Risk.Outward));
	});

	it("test_confirmClassesFor_when_all_then_every_tool_carries_it", () => {
		const confirm = confirmClassesFor(
			{ RINE_MCP_CONFIRM: "all" },
			NOT_REQUIRED,
		);

		expect(marked(confirm)).toEqual(classTools.map((tool) => tool.name));
	});

	it("test_confirmClassesFor_when_a_token_is_unknown_then_it_throws_naming_it", () => {
		const call = () =>
			confirmClassesFor({ RINE_MCP_CONFIRM: "money,everything" }, NOT_REQUIRED);

		expect(call).toThrow(ConsentEnvError);
		expect(call).toThrow("everything");
	});
});

describe("RINE_ENFORCE_OVERSIGHT", () => {
	const on = { RINE_ENFORCE_OVERSIGHT: "1" };

	it("test_confirmClassesFor_when_the_agent_is_under_oversight_then_outward_and_irreversible_carry_it", () => {
		const confirm = confirmClassesFor(on, {
			oversight: OversightState.Required,
		});

		expect(marked(confirm)).toEqual(withRisk(Risk.Outward, Risk.Irreversible));
	});

	it("test_confirmClassesFor_when_the_agent_is_not_under_oversight_then_no_marker", () => {
		expect(marked(confirmClassesFor(on, NOT_REQUIRED))).toEqual([]);
	});

	it("test_confirmClassesFor_when_the_read_failed_then_the_markers_are_added", () => {
		const confirm = confirmClassesFor(on, {
			oversight: OversightState.Unreadable,
		});

		expect(marked(confirm)).toEqual(withRisk(Risk.Outward, Risk.Irreversible));
	});

	it("test_confirmClassesFor_when_enforcement_is_off_then_oversight_changes_nothing", () => {
		const confirm = confirmClassesFor(
			{},
			{ oversight: OversightState.Required },
		);

		expect(marked(confirm)).toEqual([]);
	});

	it("test_confirmClassesFor_when_oversight_and_a_class_are_named_then_both_apply", () => {
		const confirm = confirmClassesFor(
			{ ...on, RINE_MCP_CONFIRM: "money" },
			{ oversight: OversightState.Required },
		);

		expect(marked(confirm)).toEqual(
			withRisk(Risk.Money, Risk.Outward, Risk.Irreversible),
		);
	});
});

describe("elicitFor", () => {
	function server(
		capabilities: object,
		action: "accept" | "decline" | "cancel",
	) {
		return {
			getClientCapabilities: () => capabilities,
			elicitInput: vi.fn(async () => ({ action })),
		};
	}

	it("test_elicitFor_when_the_client_has_no_elicitation_then_undefined", () => {
		expect(elicitFor(server({}, "accept") as never)).toBeUndefined();
	});

	it.each([
		["accept", true],
		["decline", false],
		["cancel", false],
	] as const)(
		"test_elicitFor_when_the_user_says_%s_then_%s",
		async (action, approved) => {
			const asked = server({ elicitation: {} }, action);
			const elicit = elicitFor(asked as never);

			expect(await elicit?.("Pay 1 USDC?")).toBe(approved);
			expect(asked.elicitInput).toHaveBeenCalledWith({
				message: "Pay 1 USDC?",
				requestedSchema: { type: "object", properties: {} },
			});
		},
	);
});
