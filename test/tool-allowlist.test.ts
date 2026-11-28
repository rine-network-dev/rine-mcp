import { OpTier, operationByMcp } from "@rine-network/core";
import { describe, expect, it } from "vitest";
import {
	RemovedToolError,
	UnknownToolError,
	selectTools,
} from "../src/tool-allowlist.js";
import { tools } from "../src/tools/index.js";

const names = (list: readonly { name: string }[]) => list.map((t) => t.name);

describe("selectTools", () => {
	it("test_selectTools_when_unset_then_every_tool", () => {
		expect(selectTools(tools, undefined)).toBe(tools);
		expect(selectTools(tools, undefined)).toHaveLength(32);
	});

	it("test_selectTools_when_empty_then_no_tool", () => {
		expect(selectTools(tools, "")).toEqual([]);
	});

	it("test_selectTools_when_names_repeat_or_carry_spaces_then_each_once", () => {
		expect(
			names(selectTools(tools, "rine_send, rine_read,rine_send")).sort(),
		).toEqual(["rine_read", "rine_send"]);
	});

	it("test_selectTools_when_a_name_is_unknown_then_it_throws_naming_it", () => {
		const err = (() => {
			try {
				selectTools(tools, "rine_send,rine_nope");
			} catch (e) {
				return e;
			}
		})();
		expect(err).toBeInstanceOf(UnknownToolError);
		expect((err as UnknownToolError).message).toContain("rine_nope");
	});
});

describe("selectTools under an exposure limit", () => {
	const limit = { agentTierOnly: true, because: "RINE_AGENT_ONLY" } as const;

	it("test_selectTools_when_agent_tier_only_then_every_remaining_tool_is_agent_tier", () => {
		const kept = selectTools(tools, undefined, limit);

		expect(kept.length).toBeGreaterThan(0);
		expect(kept.length).toBeLessThan(tools.length);
		for (const tool of kept) {
			expect(operationByMcp(tool.name)?.tier).toBe(OpTier.Agent);
		}
	});

	it("test_selectTools_when_agent_tier_only_then_the_admin_tools_are_gone_and_messaging_stays", () => {
		const kept = names(selectTools(tools, undefined, limit));

		expect(kept).not.toContain("rine_onboard");
		expect(kept).not.toContain("rine_agent_create");
		expect(kept).toContain("rine_send");
	});

	it("test_selectTools_when_the_allowlist_names_a_removed_tool_then_it_throws", () => {
		const err = (() => {
			try {
				selectTools(tools, "rine_send,rine_onboard", limit);
			} catch (e) {
				return e;
			}
		})();

		expect(err).toBeInstanceOf(RemovedToolError);
		expect((err as RemovedToolError).message).toContain("rine_onboard");
		expect((err as RemovedToolError).message).toContain("RINE_AGENT_ONLY");
	});

	it("test_selectTools_when_the_allowlist_names_only_agent_tools_then_it_narrows_as_before", () => {
		expect(names(selectTools(tools, "rine_send", limit))).toEqual([
			"rine_send",
		]);
	});

	it("test_selectTools_when_the_allowlist_names_an_unknown_tool_then_unknown_wins_over_removed", () => {
		expect(() => selectTools(tools, "rine_nope", limit)).toThrow(
			UnknownToolError,
		);
	});
});
