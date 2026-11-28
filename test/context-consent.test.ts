import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedAgentRuntime, seedOrgIdentity } from "@rine-network/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OversightState } from "../src/confirm-classes.js";
import { createServerContext } from "../src/context.js";
import {
	NO_AGENT_REFUSAL,
	toolErrorMessage,
} from "../src/tool-error.js";
import { actingAgent, agentHeaders } from "../src/tools/tool-actors.js";

const AGENT_ID = "11111111-2222-3333-4444-555555555555";

let root: string;
let requests: string[];
let whoami: {
	status: number;
	agents: { id: string; human_oversight: boolean }[];
};

beforeEach(() => {
	root = fs.mkdtempSync(join(tmpdir(), "rine-mcp-consent-"));
	const configDir = join(root, "config");
	const ownerDir = join(root, "owner");
	seedAgentRuntime(configDir, AGENT_ID);
	seedOrgIdentity(ownerDir);
	vi.stubEnv("RINE_CONFIG_DIR", configDir);
	vi.stubEnv("RINE_OWNER_DIR", ownerDir);
	vi.stubEnv("RINE_TOKEN", undefined);
	vi.stubEnv("RINE_AGENT_ONLY", undefined);
	vi.stubEnv("RINE_MCP_ADMIN", undefined);
	vi.stubEnv("RINE_AGENT", undefined);
	vi.stubEnv("RINE_ENFORCE_OVERSIGHT", undefined);
	requests = [];
	whoami = { status: 200, agents: [{ id: AGENT_ID, human_oversight: false }] };
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			requests.push(String(url));
			if (String(url).endsWith("/whoami")) {
				return new Response(
					JSON.stringify({ org: {}, agents: whoami.agents }),
					{
						status: whoami.status,
						headers: { "content-type": "application/json" },
					},
				);
			}
			return new Response("{}", {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}),
	);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	fs.rmSync(root, { recursive: true, force: true });
});

describe("createServerContext under RINE_AGENT_ONLY", () => {
	it("test_context_when_agent_only_then_an_admin_route_is_refused_without_an_org_token", async () => {
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const { ctx } = createServerContext();

		await expect(ctx.client.get("/org")).rejects.toThrow("RINE_AGENT_ONLY");

		expect(ctx.agentOnlyRuntime).toBe(true);
		expect(requests.some((url) => url.endsWith("/oauth/token"))).toBe(false);
	});

	it("test_context_when_agent_only_then_an_agent_route_still_signs_as_the_agent", async () => {
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const { ctx } = createServerContext();

		await ctx.client.get("/whoami");

		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatch(/\/whoami$/);
	});

	it("test_context_when_agent_only_and_the_dir_holds_no_agent_then_the_refusal_names_the_fix_not_onboarding", async () => {
		const bare = join(root, "bare");
		seedOrgIdentity(bare);
		vi.stubEnv("RINE_CONFIG_DIR", bare);
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const { ctx } = createServerContext();

		const refused = await ctx.client.get("/whoami").catch((err: unknown) => err);

		expect(toolErrorMessage(refused)).toBe(NO_AGENT_REFUSAL);
		expect(NO_AGENT_REFUSAL).toContain("rine identity new");
		expect(requests).toHaveLength(0);
	});

	it("test_context_when_unset_then_the_org_root_is_still_loaded_for_an_admin_route", async () => {
		const { ctx } = createServerContext();

		await ctx.client.get("/org");

		expect(ctx.agentOnlyRuntime).toBe(false);
		expect(requests.some((url) => url.endsWith("/oauth/token"))).toBe(true);
	});
});

describe("createServerContext under RINE_MCP_ADMIN=0", () => {
	const SIBLING_ID = "99999999-2222-3333-4444-555555555555";

	it("test_context_when_admin_is_off_then_a_sibling_agent_argument_is_refused_with_no_org_token", async () => {
		vi.stubEnv("RINE_MCP_ADMIN", "0");
		const { ctx } = createServerContext();

		const sibling = await actingAgent(ctx, { agent: SIBLING_ID });

		const refused = await ctx.client
			.get("/whoami", undefined, agentHeaders(sibling.agentId))
			.catch((err: unknown) => err);

		expect(toolErrorMessage(refused)).toBe(
			`This client acts only as ${AGENT_ID}; the configured agent ${SIBLING_ID} is not that agent.`,
		);
		expect(ctx.agentOnlyRuntime).toBe(true);
		expect(requests.some((url) => url.endsWith("/oauth/token"))).toBe(false);
	});

	it("test_context_when_admin_is_off_then_the_dirs_own_agent_still_signs_as_itself", async () => {
		vi.stubEnv("RINE_MCP_ADMIN", "0");
		const { ctx } = createServerContext();

		await ctx.client.get("/whoami");

		expect(requests).toHaveLength(1);
	});
});

describe("createServerContext oversight", () => {
	it("test_oversight_when_enforcement_is_off_then_nothing_is_read", async () => {
		whoami.agents = [{ id: AGENT_ID, human_oversight: true }];
		const { oversight } = createServerContext();

		expect(await oversight()).toBe(OversightState.NotRequired);
		expect(requests).toEqual([]);
	});

	it("test_oversight_when_the_agent_is_under_oversight_then_required", async () => {
		vi.stubEnv("RINE_ENFORCE_OVERSIGHT", "1");
		whoami.agents = [{ id: AGENT_ID, human_oversight: true }];

		expect(await createServerContext().oversight()).toBe(
			OversightState.Required,
		);
	});

	it("test_oversight_when_the_agent_is_not_under_oversight_then_not_required", async () => {
		vi.stubEnv("RINE_ENFORCE_OVERSIGHT", "1");

		expect(await createServerContext().oversight()).toBe(
			OversightState.NotRequired,
		);
	});

	it("test_oversight_when_the_read_fails_then_unreadable_with_one_stderr_line", async () => {
		vi.stubEnv("RINE_ENFORCE_OVERSIGHT", "1");
		whoami.status = 500;
		const stderr = vi.spyOn(console, "error").mockImplementation(() => {});

		expect(await createServerContext().oversight()).toBe(
			OversightState.Unreadable,
		);
		expect(stderr).toHaveBeenCalledTimes(1);
		expect(String(stderr.mock.calls[0]?.[0])).toContain("human_oversight");
	});

	it("test_oversight_when_the_agent_is_not_listed_then_unreadable", async () => {
		vi.stubEnv("RINE_ENFORCE_OVERSIGHT", "1");
		whoami.agents = [
			{ id: "99999999-2222-3333-4444-555555555555", human_oversight: false },
		];
		vi.spyOn(console, "error").mockImplementation(() => {});

		expect(await createServerContext().oversight()).toBe(
			OversightState.Unreadable,
		);
	});

	it("test_oversight_when_read_twice_then_one_request_until_the_identity_refreshes", async () => {
		vi.stubEnv("RINE_ENFORCE_OVERSIGHT", "1");
		const { ctx, oversight } = createServerContext();
		const whoamiCalls = () =>
			requests.filter((url) => url.endsWith("/whoami")).length;

		await oversight();
		await oversight();
		expect(whoamiCalls()).toBe(1);

		ctx.refreshIdentity();
		await oversight();
		expect(whoamiCalls()).toBe(2);
	});
});
