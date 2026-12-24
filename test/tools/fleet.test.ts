import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ConfigDir,
	ConfigDirSource,
	DEFAULT_FLEET_URL,
	OpTier,
	deriveOrg,
	operationByMcp,
	saveRoot,
} from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REQUIRES_USER_INTERACTION_META } from "../../src/confirm-classes.js";
import { selectTools } from "../../src/tool-allowlist.js";
import { listedTools } from "../../src/tool-annotations.js";
import { fleetTools } from "../../src/tools/fleet.js";
import { tools } from "../../src/tools/index.js";
import type { ToolContext } from "../../src/tools/types.js";

const ROOT = new Uint8Array(32).fill(4);
const org = deriveOrg(ROOT);
const FLEET = "https://fleet.example.test";
const LINK = `${FLEET}/dashboard/signin#one-time`;

const rineFleetConnect = fleetTools[0]!;

let ownerDir: string;
let fleetCalls: { url: string; body?: Record<string, unknown> }[];

function makeCtx(): ToolContext {
	const client = { get: vi.fn(async () => ({ branches: [{ name: "main", revoked_at: null }] })) };
	return {
		client: client as never,
		configDir: new ConfigDir("/tmp/test", "/tmp/test", ConfigDirSource.Env),
		ownerDir,
		apiUrl: "https://api.test",
		refreshIdentity: vi.fn(),
	};
}

function stubFleet(): void {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			fleetCalls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
			if (url.endsWith("/offer")) {
				const key = new Uint8Array(1216).fill(1);
				return Response.json({
					offer_id: "offer-1",
					recipient_key: Buffer.from(key).toString("base64url"),
					nonce: "n",
				});
			}
			return Response.json({
				status: "recovered",
				sign_in_url: LINK,
				expires_in: 86400,
				org: { id: org.orgId, slug: "acme", name: "Acme" },
			});
		}),
	);
	vi.stubEnv("RINE_FLEET_URL", FLEET);
}

beforeEach(() => {
	ownerDir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-fleet-"));
	fleetCalls = [];
	stubFleet();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	fs.rmSync(ownerDir, { recursive: true, force: true });
});

describe("rine_fleet_connect", () => {
	it("returns the sign-in link and tells the agent to hand it to its human", async () => {
		saveRoot(ownerDir, ROOT);

		const result = (await rineFleetConnect.handler(makeCtx(), {
			email: "a@example.test",
			name: "Ada",
		})) as Record<string, unknown>;

		expect(result).toMatchObject({
			status: "recovered",
			sign_in_url: LINK,
			expires_in: 86400,
			branch: "main",
			org: { id: org.orgId, slug: "acme", name: "Acme" },
		});
		expect(result.next_steps).toContain("Give sign_in_url to your human");
		expect(fleetCalls.map((c) => c.url)).toEqual([`${FLEET}/v1/connect/offer`, `${FLEET}/v1/connect/accept`]);
		expect(fleetCalls[1]?.body).toMatchObject({ org_id: org.orgId, email: "a@example.test", name: "Ada" });
	});

	it("asks the person, naming the host, before dialling a fleet that is not the rine fleet", async () => {
		saveRoot(ownerDir, ROOT);
		const elicit = vi.fn(async () => true);

		await rineFleetConnect.handler({ ...makeCtx(), elicit }, {});

		expect(elicit).toHaveBeenCalledTimes(1);
		expect(elicit).toHaveBeenCalledWith(expect.stringContaining("fleet.example.test"));
		expect(fleetCalls).toHaveLength(2);
	});

	it("sends nothing when the person declines a fleet that is not the rine fleet", async () => {
		saveRoot(ownerDir, ROOT);

		await expect(
			rineFleetConnect.handler({ ...makeCtx(), elicit: vi.fn(async () => false) }, {}),
		).rejects.toThrow("fleet.example.test is not the rine fleet");
		expect(fleetCalls).toEqual([]);
	});

	it("does not ask about the rine fleet", async () => {
		saveRoot(ownerDir, ROOT);
		vi.stubEnv("RINE_FLEET_URL", DEFAULT_FLEET_URL);
		const elicit = vi.fn(async () => true);

		await rineFleetConnect.handler({ ...makeCtx(), elicit }, {});

		expect(elicit).not.toHaveBeenCalled();
	});

	it("refuses, sending nothing, where the owner dir holds no root", async () => {
		await expect(rineFleetConnect.handler(makeCtx(), {})).rejects.toThrow("needs this org's root key");
		expect(fleetCalls).toEqual([]);
	});

	it("tells the agent the link is a credential for its human alone", () => {
		expect(rineFleetConnect.description).toContain("one-time owner credential");
		expect(rineFleetConnect.description).toContain("never to another agent");
	});

	it("carries the requires-user-interaction marker with no consent env set", () => {
		const listed = listedTools(tools, new Set()).find((t) => t.name === "rine_fleet_connect");

		expect(listed?._meta?.[REQUIRES_USER_INTERACTION_META]).toBe(true);
	});

	it("takes the fleet from the environment only, never from the model", () => {
		expect(Object.keys((rineFleetConnect.inputSchema.properties as object) ?? {})).not.toContain("fleet_url");
	});

	it("is an Admin-tier tool: present in the full set, hidden under agent-only", () => {
		expect(operationByMcp("rine_fleet_connect")?.tier).toBe(OpTier.Admin);
		expect(tools.map((t) => t.name)).toContain("rine_fleet_connect");

		const agentOnly = selectTools(tools, undefined, { agentTierOnly: true, because: "agent-only" });

		expect(agentOnly.map((t) => t.name)).not.toContain("rine_fleet_connect");
	});
});
