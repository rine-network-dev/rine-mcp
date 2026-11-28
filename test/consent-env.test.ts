import { ConsentEnvError } from "@rine-network/core";
import { describe, expect, it } from "vitest";
import { mcpAdminFromEnv } from "../src/consent-env.js";
import { OPEN_EXPOSURE, exposurePolicyFromEnv } from "../src/exposure-policy.js";

describe("mcpAdminFromEnv", () => {
	it.each([undefined, "", "1", "true"])(
		"test_mcpAdminFromEnv_when_%j_then_admin_tools_stay_on",
		(value) => {
			expect(mcpAdminFromEnv({ RINE_MCP_ADMIN: value })).toBe(true);
		},
	);

	it.each(["0", "false"])("test_mcpAdminFromEnv_when_%s_then_off", (value) => {
		expect(mcpAdminFromEnv({ RINE_MCP_ADMIN: value })).toBe(false);
	});

	it("test_mcpAdminFromEnv_when_the_value_is_unknown_then_it_throws_naming_it", () => {
		expect(() => mcpAdminFromEnv({ RINE_MCP_ADMIN: "off" })).toThrow(
			ConsentEnvError,
		);
		expect(() => mcpAdminFromEnv({ RINE_MCP_ADMIN: "off" })).toThrow(
			"RINE_MCP_ADMIN",
		);
	});
});

describe("exposurePolicyFromEnv", () => {
	it("test_exposurePolicyFromEnv_when_nothing_is_set_then_open", () => {
		expect(exposurePolicyFromEnv({})).toBe(OPEN_EXPOSURE);
	});

	it("test_exposurePolicyFromEnv_when_admin_is_off_then_agent_tier_only_because_of_it", () => {
		expect(exposurePolicyFromEnv({ RINE_MCP_ADMIN: "0" })).toEqual({
			agentTierOnly: true,
			because: "RINE_MCP_ADMIN",
		});
	});

	it("test_exposurePolicyFromEnv_when_agent_only_then_agent_tier_only_because_of_it", () => {
		expect(exposurePolicyFromEnv({ RINE_AGENT_ONLY: "1" })).toEqual({
			agentTierOnly: true,
			because: "RINE_AGENT_ONLY",
		});
	});

	it("test_exposurePolicyFromEnv_when_agent_only_and_admin_value_is_bad_then_it_throws", () => {
		expect(() =>
			exposurePolicyFromEnv({ RINE_AGENT_ONLY: "1", RINE_MCP_ADMIN: "nope" }),
		).toThrow(ConsentEnvError);
	});
});
