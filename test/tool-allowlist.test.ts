import { describe, expect, it } from "vitest";
import { UnknownToolError, selectTools } from "../src/tool-allowlist.js";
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
