import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigDir, ConfigDirSource, ProjectDirRefusalCode, refusalText, SpiffeVerificationError } from "@rine-network/core";
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockAgentKeysExist = vi.fn();
const mockWalletKeyExists = vi.fn();
const mockGetWalletAddress = vi.fn();
const mockLoadPolicy = vi.fn();
const mockAgentKeyMatches = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@rine-network/core")>();
	return {
		...orig,
		agentKeysExist: (...args: unknown[]) => mockAgentKeysExist(...args),
		walletKeyExists: (...args: unknown[]) => mockWalletKeyExists(...args),
		getWalletAddress: (...args: unknown[]) => mockGetWalletAddress(...args),
		loadPolicy: (...args: unknown[]) => mockLoadPolicy(...args),
		agentKeyMatches: (...args: unknown[]) => mockAgentKeyMatches(...args),
	};
});

const { PrincipalKind, principalString, saveProfiles, writeIdentityFile } =
	await import("@rine-network/core");
const { identityTools } = await import("../../src/tools/identity.js");

const ORG_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const AGENT_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

/** A real runtime dir carrying a `default` profile for `poll_url`. */
function writeProfile(dir: string, pollUrl?: string): void {
	saveProfiles(dir, {
		default: {
			org_id: ORG_ID,
			principal: principalString({
				kind: PrincipalKind.Agent,
				agentId: AGENT_ID,
			}),
			...(pollUrl === undefined ? {} : { poll_url: pollUrl }),
		},
	});
}

const rineWhoami = identityTools.find((t) => t.name === "rine_whoami")!;
const rinePoll = identityTools.find((t) => t.name === "rine_poll")!;
const rineVerifyIdentity = identityTools.find(
	(t) => t.name === "rine_verify_identity",
)!;

function makeCtx(configDir = "/tmp/test"): ToolContext {
	return {
		client: { get: vi.fn(), post: vi.fn() } as never,
		configDir: new ConfigDir(configDir, configDir, ConfigDirSource.Env),
		ownerDir: "/tmp/test-owner",
		apiUrl: "https://api.test",
		refreshIdentity: vi.fn(),
	};
}

describe("rine_whoami", () => {
	beforeEach(() => {
		mockAgentKeysExist.mockReset();
		mockWalletKeyExists.mockReset().mockReturnValue(false);
		mockGetWalletAddress.mockReset();
		mockLoadPolicy.mockReset().mockReturnValue(null);
		mockAgentKeyMatches.mockReset().mockResolvedValue(new Map());
	});

	it("returns org and agents with has_keys flag", async () => {
		const ctx = makeCtx();
		const org = { id: "org-1", name: "Acme", slug: "acme", trust_tier: 1 };
		const agents = [
			{ id: "a1", name: "bot", handle: "bot@acme.rine.network" },
			{ id: "a2", name: "helper", handle: "helper@acme.rine.network" },
		];
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			org,
			principal: { kind: "branch", branch: "partner", agent_id: null },
			agents,
		});
		mockAgentKeysExist.mockImplementation(
			(_dir: string, id: string) => id === "a1",
		);

		const result = (await rineWhoami.handler(ctx, {})) as {
			org: unknown;
			agents: Array<{ has_keys: boolean }>;
		};
		expect(result.org).toEqual(org);
		// A branch principal is admitted by /whoami only; /org is org-only.
		expect(ctx.client.get).toHaveBeenCalledTimes(1);
		expect(ctx.client.get).toHaveBeenCalledWith("/whoami");
		expect(result.agents).toHaveLength(2);
		expect(result.agents[0]!.has_keys).toBe(true);
		expect(result.agents[1]!.has_keys).toBe(false);
	});

	it("reports the project dirs the resolution skipped", async () => {
		const dir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-whoami-"));
		try {
			writeProfile(dir);
			const refused = [
				{ dir: "/repo/.rine", code: ProjectDirRefusalCode.NotBound, reason: refusalText(ProjectDirRefusalCode.NotBound), copied_from: "/elsewhere/.rine" },
			];
			const ctx = {
				...makeCtx(dir),
				configDir: new ConfigDir(dir, dir, ConfigDirSource.Env, refused),
			};
			(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
				org: { id: ORG_ID },
				agents: [],
			});

			const result = (await rineWhoami.handler(ctx, {})) as Record<string, unknown>;

			expect(result).toMatchObject({ refused_project_dirs: refused });
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("reports the config dir, its source, the tiers and the agent's oversight", async () => {
		const dir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-whoami-"));
		try {
			writeProfile(dir);
			const ctx = {
				...makeCtx(dir),
				configDir: new ConfigDir(dir, dir, ConfigDirSource.Project),
			};
			(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
				org: { id: ORG_ID },
				agents: [{ id: AGENT_ID, name: "bot", handle: "bot@acme", human_oversight: true }],
			});

			const result = (await rineWhoami.handler(ctx, {})) as Record<string, unknown>;

			expect(result).toMatchObject({
				config_dir: dir,
				source: "project",
				tiers: { agent: `agent:${AGENT_ID}`, admin: null },
				human_oversight: true,
			});
			expect(result).not.toHaveProperty("copied_from");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("reports the admin tier from the owner dir's profile and copied_from for a copied dir", async () => {
		const dir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-whoami-"));
		const owner = fs.mkdtempSync(join(tmpdir(), "rine-mcp-whoami-owner-"));
		try {
			writeProfile(dir);
			saveProfiles(owner, {
				default: {
					org_id: ORG_ID,
					principal: principalString({ kind: PrincipalKind.Org, orgId: ORG_ID }),
				},
			});
			writeIdentityFile(dir, {
				home: "/elsewhere/.rine",
				handle: "bot@acme",
				created_at: "2026-11-20T00:00:00Z",
			});
			const ctx = { ...makeCtx(dir), ownerDir: owner };
			(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
				org: { id: ORG_ID },
				agents: [],
			});

			const result = (await rineWhoami.handler(ctx, {})) as Record<string, unknown>;

			expect(result).toMatchObject({
				tiers: { agent: `agent:${AGENT_ID}`, admin: `org:${ORG_ID}` },
				copied_from: "/elsewhere/.rine",
				human_oversight: null,
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
			fs.rmSync(owner, { recursive: true, force: true });
		}
	});

	it("surfaces the wallet address + policy-present flag, never key material", async () => {
		const ctx = makeCtx();
		const org = { id: "org-1", name: "Acme", slug: "acme", trust_tier: 2 };
		const agents = [
			{ id: "a1", name: "bot", handle: "bot@acme.rine.network" },
			{ id: "a2", name: "helper", handle: "helper@acme.rine.network" },
		];
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			org,
			principal: { kind: "branch", branch: "partner", agent_id: null },
			agents,
		});
		mockAgentKeysExist.mockReturnValue(true);
		// a1 has a wallet + policy; a2 has neither.
		mockWalletKeyExists.mockImplementation(
			(_dir: string, id: string) => id === "a1",
		);
		mockGetWalletAddress.mockReturnValue(
			"0xAbC0000000000000000000000000000000000001",
		);
		mockLoadPolicy.mockImplementation((_dir: string, id: string) =>
			id === "a1" ? { perTxCap: "1.00" } : null,
		);

		const result = (await rineWhoami.handler(ctx, {})) as {
			agents: Array<{
				wallet_address: string | null;
				has_payment_policy: boolean;
			}>;
		};

		expect(result.agents[0]!.wallet_address).toBe(
			"0xAbC0000000000000000000000000000000000001",
		);
		expect(result.agents[0]!.has_payment_policy).toBe(true);
		expect(result.agents[1]!.wallet_address).toBeNull();
		expect(result.agents[1]!.has_payment_policy).toBe(false);
		// The private key is never derived/returned; only the public address.
		expect(JSON.stringify(result).toLowerCase()).not.toContain("private");
		expect(mockGetWalletAddress).toHaveBeenCalledTimes(1); // only for the wallet agent
	});

	it("tells a model this is where a member_agent_ids UUID resolves", () => {
		// This surface emits raw wire, so `rine_groups` hands back agent UUIDs
		// and renders no clause about them. Nothing else pairs an id with a
		// handle — without this pointer a model reads `member_agent_ids` and has
		// no way to learn whether one of them is its own. The description is the
		// only place it can be told, and nothing else in the tree pins it.
		expect(rineWhoami.description).toContain("member_agent_ids");
		expect(rineWhoami.description).toContain("rine_groups");
	});

	it("test_whoami_when_key_match_read_fails_still_lists_agents_without_key_match", async () => {
		mockAgentKeyMatches.mockRejectedValue(new Error("GET /agents/keys 503"));
		const ctx = makeCtx();
		const get = ctx.client.get as ReturnType<typeof vi.fn>;
		get.mockResolvedValue({
			org: { id: "org-1" },
			agents: [{ id: "a-1" }],
		});

		const result = (await rineWhoami.handler(ctx, {})) as {
			agents: Array<{ id: string; key_match?: string }>;
		};

		expect(result.agents.map((a) => a.id)).toEqual(["a-1"]);
		expect(result.agents[0]!.key_match).toBeUndefined();
	});

	it("test_whoami_when_three_agents_reads_server_keys_in_one_batch_call", async () => {
		const actual =
			await vi.importActual<typeof import("@rine-network/core")>(
				"@rine-network/core",
			);
		mockAgentKeyMatches.mockImplementation(actual.agentKeyMatches);
		const ctx = makeCtx();
		const ids = [1, 2, 3].map((n) => `${n}0000000-0000-4000-8000-000000000000`);
		const [a1, a2] = ids;
		const served = {
			signing_public_key: { x: "s" },
			encryption_public_key: { x: "e" },
		};
		const get = ctx.client.get as ReturnType<typeof vi.fn>;
		get.mockImplementation(async (path: string) =>
			path === "/whoami"
				? { org: { id: "org-1" }, agents: ids.map((id) => ({ id })) }
				: { keys: { [a1!]: served, [a2!]: served } },
		);

		const result = (await rineWhoami.handler(ctx, {})) as {
			agents: Array<{ id: string; key_match: string }>;
		};

		expect(get.mock.calls.map((call) => call.slice(0, 2))).toEqual([
			["/whoami"],
			["/agents/keys", { ids: ids.join(",") }],
		]);
		// No keys on this (empty) dir: published ones are another machine's.
		expect(result.agents.map((a) => a.key_match)).toEqual([
			"server_only",
			"server_only",
			"none",
		]);
	});
});

describe("rine_poll", () => {
	let configDir: string;

	beforeEach(() => {
		configDir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-poll-test-"));
		vi.restoreAllMocks();
	});

	afterEach(() => {
		fs.rmSync(configDir, { recursive: true, force: true });
	});

	it("returns count from poll URL", async () => {
		writeProfile(configDir, "https://api.test/poll/token");
		const ctx = makeCtx(configDir);
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve({ count: 3 }),
			}),
		);

		const result = (await rinePoll.handler(ctx, {})) as { count: number };
		expect(result.count).toBe(3);
		expect(fetch).toHaveBeenCalledWith(
			"https://api.test/poll/token",
			expect.anything(),
		);
	});

	it("throws when no poll token configured", async () => {
		writeProfile(configDir);
		const ctx = makeCtx(configDir);
		await expect(rinePoll.handler(ctx, {})).rejects.toThrow(
			"No poll token found",
		);
	});

	it("throws on non-ok response", async () => {
		writeProfile(configDir, "https://api.test/poll/token");
		const ctx = makeCtx(configDir);
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: false,
				status: 401,
				statusText: "Unauthorized",
			}),
		);

		await expect(rinePoll.handler(ctx, {})).rejects.toThrow("Poll failed: 401");
	});
});

describe("rine_verify_identity", () => {
	beforeEach(() => {
		// Falsy value → hasSpiffeEndpoint() is false, exercising the no-endpoint path.
		vi.stubEnv("SPIFFE_ENDPOINT_SOCKET", "");
	});

	afterAll(() => {
		vi.unstubAllEnvs();
	});

	it("posts a challenge then verify with the supplied svid and returns the result", async () => {
		const ctx = makeCtx();
		const verified = {
			agent_id: "a1",
			spiffe_id: "spiffe://acme.example/workload",
			trust_domain: "acme.example",
			trust_tier: 2,
			verified_at: "2026-07-10T00:00:00Z",
		};
		(ctx.client.post as ReturnType<typeof vi.fn>)
			.mockResolvedValueOnce({
				audience: "spiffe://challenge.rine.network/tok",
				expires_in: 300,
			})
			.mockResolvedValueOnce(verified);

		const result = await rineVerifyIdentity.handler(ctx, {
			agent_id: "a1",
			svid: "jwt.svid.here",
		});

		expect(result).toEqual(verified);
		const post = ctx.client.post as ReturnType<typeof vi.fn>;
		expect(post).toHaveBeenNthCalledWith(1, "/agents/a1/verify-svid/challenge");
		expect(post).toHaveBeenNthCalledWith(2, "/agents/a1/verify-svid", {
			svid: "jwt.svid.here",
		});
	});

	it("throws (never a silent no-op) when no svid and no SPIFFE endpoint", async () => {
		const ctx = makeCtx();

		await expect(
			rineVerifyIdentity.handler(ctx, { agent_id: "a1" }),
		).rejects.toThrow(SpiffeVerificationError);
		// Checked first: the challenge is rate-limited, so no SVID spends no request.
		expect(ctx.client.post).not.toHaveBeenCalled();
	});
});
