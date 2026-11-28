import { AdminTierUnavailableError, siblingRefusal } from "@rine-network/core";
import { describe, expect, it } from "vitest";
import { ADMIN_REFUSAL, toolErrorMessage } from "../src/tool-error.js";

describe("toolErrorMessage", () => {
	it("test_toolErrorMessage_when_the_admin_tier_is_refused_without_a_sibling_then_it_names_this_servers_switches", () => {
		expect(toolErrorMessage(new AdminTierUnavailableError())).toBe(ADMIN_REFUSAL);
	});

	it("test_toolErrorMessage_when_a_sibling_agent_was_named_then_it_is_the_sibling_sentence", () => {
		const sibling = { ownAgent: "ops@acme.rine.network", named: "billing@acme.rine.network" };

		expect(toolErrorMessage(new AdminTierUnavailableError(sibling))).toBe(siblingRefusal(sibling));
	});

	it("test_toolErrorMessage_when_any_other_error_then_it_is_the_message", () => {
		expect(toolErrorMessage(new Error("boom"))).toBe("boom");
		expect(toolErrorMessage("plain")).toBe("plain");
	});
});
