import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	PrincipalKind,
	deriveOrg,
	pinsFor,
	principalString,
	saveProfiles,
	saveRoot,
} from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_ROOT, seedAgentKeys } from "@rine-network/core/testing";

const mockStartupEscrowSweep = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@rine-network/core")>();
	return {
		...orig,
		startupEscrowSweep: (...args: unknown[]) => mockStartupEscrowSweep(...args),
	};
});

const { createServerContext } = await import("../src/context.js");

const AGENT_ID = "11111111-2222-3333-4444-555555555555";
const SECOND_AGENT_ID = "66666666-7777-8888-9999-aaaaaaaaaaaa";

const ORG_ID = deriveOrg(FIXTURE_ROOT).orgId;

let configDir: string;
let ownerDir: string;
let savedConfigDir: string | undefined;
let savedOwnerDir: string | undefined;
let savedToken: string | undefined;

/** A fresh temp dir; the owner dir must stay outside any git checkout, tmpdir is fine. */
function freshDir(prefix: string): string {
	return fs.mkdtempSync(join(tmpdir(), prefix));
}

/** Seed the owner dir with the fixture org root and its `default` org profile. */
function seedOwner(): void {
	saveRoot(ownerDir, FIXTURE_ROOT);
	saveProfiles(ownerDir, {
		default: {
			org_id: ORG_ID,
			principal: principalString({ kind: PrincipalKind.Org, orgId: ORG_ID }),
		},
	});
}

/** Let the deferred `sweepEscrowAtStart` body run. */
async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
}

function restoreEnv(name: string, value: string | undefined): void {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

beforeEach(() => {
	configDir = freshDir("rine-mcp-ctx-config-");
	ownerDir = freshDir("rine-mcp-ctx-owner-");
	savedConfigDir = process.env.RINE_CONFIG_DIR;
	savedOwnerDir = process.env.RINE_OWNER_DIR;
	savedToken = process.env.RINE_TOKEN;
	process.env.RINE_CONFIG_DIR = configDir;
	process.env.RINE_OWNER_DIR = ownerDir;
	delete process.env.RINE_TOKEN;
	mockStartupEscrowSweep.mockReset();
});

afterEach(() => {
	fs.rmSync(configDir, { recursive: true, force: true });
	fs.rmSync(ownerDir, { recursive: true, force: true });
	restoreEnv("RINE_CONFIG_DIR", savedConfigDir);
	restoreEnv("RINE_OWNER_DIR", savedOwnerDir);
	restoreEnv("RINE_TOKEN", savedToken);
});

describe("createServerContext own-identity pins", () => {
	it("pins the own org and every local agent, and re-pins after refreshIdentity", () => {
		seedOwner();
		seedAgentKeys(configDir, AGENT_ID);

		const { ctx } = createServerContext();
		const pins = pinsFor(ctx.client);

		expect(pins.ownOrgId).toBe(ORG_ID);
		expect(pins.ownAgentIds.has(AGENT_ID)).toBe(true);

		seedAgentKeys(configDir, SECOND_AGENT_ID);
		expect(pins.ownAgentIds.has(SECOND_AGENT_ID)).toBe(false);

		ctx.refreshIdentity();
		expect(pins.ownAgentIds.has(SECOND_AGENT_ID)).toBe(true);
	});
});

describe("createServerContext operator pin", () => {
	const SEAT_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
	const SEAT_KEY = "A".repeat(43);

	afterEach(() => {
		delete process.env.RINE_OPERATOR_AGENT_ID;
		delete process.env.RINE_OPERATOR_SIGNING_KEY;
		delete process.env.RINE_OPERATOR_HANDLE;
	});

	it("reads the seat and its full key from the environment", () => {
		process.env.RINE_OPERATOR_AGENT_ID = SEAT_ID;
		process.env.RINE_OPERATOR_SIGNING_KEY = SEAT_KEY;

		expect(createServerContext().ctx.operator?.pin).toEqual({
			agentId: SEAT_ID,
			signingKey: SEAT_KEY,
		});
	});

	it("leaves a seat handle in the environment out of the pin, since no tool row uses one", () => {
		process.env.RINE_OPERATOR_AGENT_ID = SEAT_ID;
		process.env.RINE_OPERATOR_SIGNING_KEY = SEAT_KEY;
		process.env.RINE_OPERATOR_HANDLE = "ops@acme.rine.network";

		expect(createServerContext().ctx.operator?.pin).toEqual({
			agentId: SEAT_ID,
			signingKey: SEAT_KEY,
		});
	});

	it("has no pin when only one of the two variables is set", () => {
		process.env.RINE_OPERATOR_AGENT_ID = SEAT_ID;

		expect(createServerContext().ctx.operator?.pin).toBeNull();
	});

	it("has no pin when the environment names no seat", () => {
		expect(createServerContext().ctx.operator?.pin).toBeNull();
	});

	it("treats blank values as no pin", () => {
		process.env.RINE_OPERATOR_AGENT_ID = "  ";
		process.env.RINE_OPERATOR_SIGNING_KEY = SEAT_KEY;

		expect(createServerContext().ctx.operator?.pin).toBeNull();
	});
});

describe("createServerContext without an identity", () => {
	it("pins no org and refuses a request with Not registered", async () => {
		const { ctx } = createServerContext();

		expect(pinsFor(ctx.client).ownOrgId).toBeUndefined();
		await expect(ctx.client.get("/org")).rejects.toThrow("Not registered");
	});
});

describe("createServerContext when another process onboards later", () => {
	it("stops refusing with Not registered once the owner dir holds an org", async () => {
		const { ctx } = createServerContext();
		await expect(ctx.client.get("/org")).rejects.toThrow("Not registered");

		seedOwner();
		seedAgentKeys(configDir, AGENT_ID);
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
		try {
			await expect(ctx.client.get("/org")).rejects.toThrow(/offline|fetch/);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe("sweepEscrowAtStart", () => {
	it("sweeps once per call with no agent id for an org principal", async () => {
		seedOwner();
		const { ctx, sweepEscrowAtStart } = createServerContext();

		sweepEscrowAtStart();
		await flushMicrotasks();
		expect(mockStartupEscrowSweep).toHaveBeenCalledTimes(1);
		expect(mockStartupEscrowSweep).toHaveBeenCalledWith(
			ctx.client,
			configDir,
			undefined,
		);

		sweepEscrowAtStart();
		await flushMicrotasks();
		expect(mockStartupEscrowSweep).toHaveBeenCalledTimes(2);
	});

	it("never throws when the sweep rejects", async () => {
		seedOwner();
		mockStartupEscrowSweep.mockRejectedValue(new Error("sweep failed"));
		const { sweepEscrowAtStart } = createServerContext();

		expect(() => sweepEscrowAtStart()).not.toThrow();
		await flushMicrotasks();
		expect(mockStartupEscrowSweep).toHaveBeenCalledTimes(1);
	});
});

describe("createServerContext identity dir", () => {
	it("reports the config dir and the rung that chose it", () => {
		const { ctx } = createServerContext();

		expect(ctx.configDir.path).toBe(configDir);
		expect(ctx.configDir.source).toBe("env");
	});

	it("signs an agent-tier request as the agent while the owner dir holds the root", async () => {
		seedOwner();
		seedAgentKeys(configDir, AGENT_ID);
		saveProfiles(configDir, {
			default: {
				org_id: ORG_ID,
				principal: principalString({ kind: PrincipalKind.Agent, agentId: AGENT_ID }),
			},
		});
		const bodies: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: { body?: unknown }) => {
				if (String(url).endsWith("/oauth/token")) {
					bodies.push(String(init?.body));
					return new Response(
						JSON.stringify({ access_token: "t", expires_in: 900, token_type: "bearer" }),
						{ status: 200 },
					);
				}
				return new Response("{}", { status: 200 });
			}),
		);
		try {
			const { ctx } = createServerContext();
			await ctx.client.get("/whoami");
		} finally {
			vi.unstubAllGlobals();
		}

		expect(bodies.length).toBeGreaterThan(0);
		const assertion = decodeURIComponent(bodies[0]!.match(/client_assertion=([^&]+)/)?.[1] ?? "");
		const claims = JSON.parse(Buffer.from(assertion.split(".")[1]!, "base64url").toString());
		expect(claims.sub).toBe(`agent:${AGENT_ID}`);
	});
});
