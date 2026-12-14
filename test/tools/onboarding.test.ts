import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AGENT_ONLY_LIST_NOTICE,
	ConfigDir,
	ConfigDirSource,
	NoCustodyError,
	OPS_NAME_NOTE,
	RineApiError,
	saveBranchSecrets,
	saveProfiles,
	deriveAgent,
	deriveBranch,
	deriveOrg,
	saveRoot,
	verificationWordsForKey,
} from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolErrorMessage } from "../../src/tool-error.js";
import type { ToolContext } from "../../src/tools/types.js";
import { FIXTURE_ROOT, seedAgentKeys } from "@rine-network/core/testing";

const mockResolveAuth = vi.fn();
const mockValidateSlug = vi.fn();
const mockPerformRegistration = vi.fn();
const mockPerformAgentCreation = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@rine-network/core")>();
	return {
		...orig,
		resolveAuth: (...args: unknown[]) => mockResolveAuth(...args),
		validateSlug: (...args: unknown[]) => mockValidateSlug(...args),
		performRegistration: (...args: unknown[]) => mockPerformRegistration(...args),
		performAgentCreation: (...args: unknown[]) => mockPerformAgentCreation(...args),
	};
});

const { onboardingTools } = await import("../../src/tools/onboarding.js");

const rineOnboard = onboardingTools.find((t) => t.name === "rine_onboard")!;
const rineAgentCreate = onboardingTools.find((t) => t.name === "rine_agent_create")!;

let ownerDir: string;

function makeCtx(configDir = "/tmp/test"): ToolContext {
	const admin = { get: vi.fn() };
	const client = { get: vi.fn(), post: vi.fn(), asAdmin: vi.fn(() => admin) };
	return {
		client: client as never,
		configDir: new ConfigDir(configDir, configDir, ConfigDirSource.Env),
		ownerDir,
		apiUrl: "https://api.test",
		refreshIdentity: vi.fn(),
	};
}

const validParams = { email: "a@b.com", org_name: "Acme", org_slug: "acme", agent_name: "bot" };

/**
 * Verification words on the broadest surface: `rine_onboard` is not
 * allowlist-gated and OpenClaw lifts these tools verbatim, so what they return
 * about verification words is what most hosts will ever show. The words must
 * be recomputed from the config dir's own signing key — a fixture that echoed
 * the server's string back would pass whatever the tool did with it.
 */
const KEYED_AGENT_ID = "11111111-2222-3333-4444-555555555555";
let keyedConfigDir: string;
let keyedWords: string;

function makeKeyedCtx(): ToolContext {
	return makeCtx(keyedConfigDir);
}

beforeEach(() => {
	keyedConfigDir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-onboard-"));
	ownerDir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-onboard-owner-"));
	saveRoot(ownerDir, FIXTURE_ROOT);
	seedAgentKeys(keyedConfigDir, KEYED_AGENT_ID);
	const branch = deriveBranch(deriveOrg(FIXTURE_ROOT), "main");
	keyedWords = verificationWordsForKey(
		deriveAgent(branch, KEYED_AGENT_ID, 0).ed25519.publicKey,
	);
});

afterEach(() => {
	fs.rmSync(keyedConfigDir, { recursive: true, force: true });
	fs.rmSync(ownerDir, { recursive: true, force: true });
});

function resetAllMocks(): void {
	mockResolveAuth.mockReset();
	mockValidateSlug.mockReset();
	mockPerformRegistration.mockReset();
	mockPerformAgentCreation.mockReset();
}

describe("rine_onboard", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		resetAllMocks();
	});

	it("returns already_registered when an identity exists", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue({ signer: {}, orgId: "org-1" });
		mockValidateSlug.mockReturnValue(true);
		const org = { id: "org-1", name: "Acme", slug: "acme" };
		const agents = { items: [{ id: "a1", name: "bot" }], total: 1 };
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce(org);
		(ctx.client.asAdmin().get as ReturnType<typeof vi.fn>).mockResolvedValueOnce(agents);

		const result = (await rineOnboard.handler(ctx, validParams)) as {
			status: string; config_dir: string; org: unknown; agents: unknown;
		};

		expect(result.status).toBe("already_registered");
		expect(result.config_dir).toBe("/tmp/test");
		expect(result.org).toEqual(org);
		expect(result.agents).toEqual(agents);
		expect(mockPerformRegistration).not.toHaveBeenCalled();
		// An org another process onboarded is pinned before the first signed request.
		expect(ctx.refreshIdentity).toHaveBeenCalledTimes(1);
	});

	it("lists the whole org as the admin tier when the runtime holds the org root", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue({ signer: {}, orgId: "org-1" });
		mockValidateSlug.mockReturnValue(true);
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({});

		const result = (await rineOnboard.handler(ctx, validParams)) as Record<string, unknown>;

		expect(ctx.client.asAdmin().get).toHaveBeenCalledWith("/agents");
		expect(result).not.toHaveProperty("agents_note");
	});

	it("lists the acting agent only, and says so, when the runtime is agent-only", async () => {
		const ctx = { ...makeCtx(), agentOnlyRuntime: true };
		mockResolveAuth.mockReturnValue({ signer: {}, orgId: "org-1" });
		mockValidateSlug.mockReturnValue(true);
		const get = ctx.client.get as ReturnType<typeof vi.fn>;
		get.mockResolvedValueOnce({}).mockResolvedValueOnce({ items: [{ id: "a1" }] });

		const result = (await rineOnboard.handler(ctx, validParams)) as Record<string, unknown>;

		expect(get).toHaveBeenLastCalledWith("/agents");
		expect(ctx.client.asAdmin().get).not.toHaveBeenCalled();
		expect(result.agents_note).toBe(AGENT_ONLY_LIST_NOTICE);
	});

	it("rejects invalid slug before network call", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(false);

		await expect(rineOnboard.handler(ctx, {
			...validParams, org_slug: "Bad Slug!",
		})).rejects.toThrow("org_slug must be");

		expect(mockPerformRegistration).not.toHaveBeenCalled();
	});

	it("shows a project's .rine link as config_dir when already registered", async () => {
		const ctx = {
			...makeCtx(),
			configDir: new ConfigDir(
				"/home/u/.config/rine-ids/project.app",
				"/work/app/.rine",
				ConfigDirSource.Project,
			),
		};
		mockResolveAuth.mockReturnValue({ signer: {}, orgId: "org-1" });
		mockValidateSlug.mockReturnValue(true);
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValue({});

		const result = (await rineOnboard.handler(ctx, validParams)) as { config_dir: string };

		expect(result.config_dir).toBe("/work/app/.rine");
	});

	it("completes full registration flow", async () => {
		const ctx = {
			...makeCtx(),
			configDir: new ConfigDir("/tmp/test", "/work/app/.rine", ConfigDirSource.Project),
		};
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockResolvedValue({
			org_id: "org-1",
			org_words: "alpha bravo",
			phrase_path: "/tmp/test/recovery-phrase.txt",
		});
		mockPerformAgentCreation.mockResolvedValue({
			id: "00000000-0000-0000-0000-000000000001",
			name: "bot",
			handle: "bot@acme.rine.network",
			verification_words: "alpha bravo",
			poll_url: "https://api.test/poll/tok",
		});

		const result = (await rineOnboard.handler(ctx, validParams)) as {
			status: string; agent: { handle: string }; poll_url: string;
			recovery_phrase_file: string; config_dir: string;
		};

		expect(result.status).toBe("registered");
		expect(result.config_dir).toBe("/work/app/.rine");
		expect(result.agent.handle).toBe("bot@acme.rine.network");
		expect(result.poll_url).toBe("https://api.test/poll/tok");
		expect(result.recovery_phrase_file).toBe("/tmp/test/recovery-phrase.txt");

		// Core functions called with correct params
		expect(mockPerformRegistration).toHaveBeenCalledWith(
			"https://api.test", { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir }, "default",
			{ email: "a@b.com", slug: "acme", name: "Acme" },
		);
		expect(mockPerformAgentCreation).toHaveBeenCalledWith(
			ctx.client, { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir }, "default",
			{ name: "bot" },
		);
		expect(ctx.refreshIdentity).toHaveBeenCalledTimes(2);
	});

	it("never returns the recovery phrase, only its file path", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		const words = Array.from({ length: 24 }, (_, i) => `word${i}`);
		const phrase = words.join(" ");
		const phrasePath = join(keyedConfigDir, "recovery-phrase.txt");
		fs.writeFileSync(phrasePath, phrase);
		mockPerformRegistration.mockResolvedValue({
			org_id: "org-1",
			org_words: "alpha bravo",
			phrase_path: phrasePath,
		});
		mockPerformAgentCreation.mockResolvedValue({
			id: KEYED_AGENT_ID,
			name: "bot",
			handle: "bot@acme.rine.network",
			verification_words: keyedWords,
		});

		const result = await rineOnboard.handler(ctx, validParams);
		const serialized = JSON.stringify(result);

		expect(serialized).toContain(phrasePath);
		expect(serialized).not.toContain(phrase);
		for (let i = 0; i + 4 <= words.length; i++) {
			expect(serialized).not.toContain(words.slice(i, i + 4).join(" "));
		}

		expect(mockPerformRegistration).toHaveBeenCalledWith(
			"https://api.test", { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir }, "default",
			{ email: "a@b.com", slug: "acme", name: "Acme" },
		);
		expect(mockPerformAgentCreation).toHaveBeenCalledWith(
			ctx.client, { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir }, "default",
			{ name: "bot" },
		);
	});

	it("recomputes the words from this config dir's key, and ships both values", async () => {
		const ctx = makeKeyedCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockResolvedValue({
			org_id: "org-1",
			org_words: "alpha bravo",
			phrase_path: "/tmp/test/recovery-phrase.txt",
		});
		mockPerformAgentCreation.mockResolvedValue({
			id: KEYED_AGENT_ID,
			name: "bot",
			handle: "bot@acme.rine.network",
			verification_words: keyedWords,
		});

		const result = (await rineOnboard.handler(ctx, validParams)) as {
			agent: { verification_words: string; verification: Record<string, unknown> };
		};

		expect(result.agent.verification_words).toBe(keyedWords);
		expect(result.agent.verification).toEqual({
			status: "match",
			computed: keyedWords,
			asserted: keyedWords,
			match: true,
		});
	});

	it("reports a mismatch as a state, keeping both values", async () => {
		const ctx = makeKeyedCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockResolvedValue({
			org_id: "org-1",
			org_words: "alpha bravo",
			phrase_path: "/tmp/test/recovery-phrase.txt",
		});
		mockPerformAgentCreation.mockResolvedValue({
			id: KEYED_AGENT_ID,
			name: "bot",
			handle: "bot@acme.rine.network",
			verification_words: "abandon ability able about above",
		});

		const result = (await rineOnboard.handler(ctx, validParams)) as {
			agent: { verification: { status: string; computed: string; asserted: string } };
		};

		expect(result.agent.verification.status).toBe("mismatch");
		expect(result.agent.verification.computed).toBe(keyedWords);
		expect(result.agent.verification.asserted).toBe("abandon ability able about above");
	});

	it("propagates registration errors", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockRejectedValue(new Error("Conflict: Slug already taken"));

		await expect(rineOnboard.handler(ctx, validParams))
			.rejects.toThrow("Conflict: Slug already taken");
	});

	it("states a refused registration by its sentence, not behind the status", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockRejectedValue(
			new RineApiError(409, "Conflict: Slug already taken"),
		);

		await expect(rineOnboard.handler(ctx, validParams))
			.rejects.toMatchObject({ message: "Conflict: Slug already taken" });
	});

	it("propagates rate limit errors", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockRejectedValue(new Error("Rate limited — please wait"));

		await expect(rineOnboard.handler(ctx, validParams))
			.rejects.toThrow("Rate limited");
	});

	it("propagates challenge expired errors", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockRejectedValue(new Error("Challenge expired — please try again"));

		await expect(rineOnboard.handler(ctx, validParams))
			.rejects.toThrow("Challenge expired");
	});

	it("propagates unsupported algorithm errors", async () => {
		const ctx = makeCtx();
		mockResolveAuth.mockReturnValue(undefined);
		mockValidateSlug.mockReturnValue(true);
		mockPerformRegistration.mockRejectedValue(
			new Error("Unsupported algorithm: unknown-v2. Please upgrade."),
		);

		await expect(rineOnboard.handler(ctx, validParams))
			.rejects.toThrow("Unsupported algorithm: unknown-v2");
	});
});

describe("rine_agent_create", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		resetAllMocks();
	});

	it("test_create_when_the_owner_dir_holds_no_root_then_it_refuses_with_the_custody_sentence_and_asks_nothing", async () => {
		const ctx = makeCtx();
		fs.rmSync(ownerDir, { recursive: true, force: true });
		fs.mkdirSync(ownerDir);

		const refused = await rineAgentCreate.handler(ctx, { name: "helper" }).catch((e: unknown) => e);

		expect(refused).toBeInstanceOf(NoCustodyError);
		expect(toolErrorMessage(refused)).toBe(
			`There is no org root in ${ownerDir} and no key for branch 'main' in /tmp/test, so this runtime cannot create an agent or rotate its keys. ` +
				"Run it where the org root lives, or point RINE_OWNER_DIR at it.",
		);
		expect(mockPerformAgentCreation).not.toHaveBeenCalled();
		expect(ctx.client.post).not.toHaveBeenCalled();
	});

	it("test_create_when_a_delegate_holds_the_branch_keys_then_it_passes_the_precheck", async () => {
		const configDir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-delegate-"));
		const org = deriveOrg(FIXTURE_ROOT);
		saveBranchSecrets(configDir, deriveBranch(org, "main"));
		saveProfiles(configDir, {
			default: { org_id: org.orgId, principal: `branch:${org.orgId}:main`, branch: "main" },
		});
		fs.rmSync(ownerDir, { recursive: true, force: true });
		fs.mkdirSync(ownerDir);
		mockPerformAgentCreation.mockResolvedValue({
			id: "00000000-0000-0000-0000-000000000003",
			name: "helper",
			handle: "helper@acme.rine.network",
			verification_words: "echo foxtrot",
			poll_url: "https://api.test/poll/tok3",
		});

		try {
			const created = (await rineAgentCreate.handler(makeCtx(configDir), { name: "helper" })) as { id: string };

			expect(created.id).toBe("00000000-0000-0000-0000-000000000003");
			expect(mockPerformAgentCreation).toHaveBeenCalledTimes(1);
		} finally {
			fs.rmSync(configDir, { recursive: true, force: true });
		}
	});

	it("creates agent with poll_url", async () => {
		const ctx = makeCtx();
		mockPerformAgentCreation.mockResolvedValue({
			id: "00000000-0000-0000-0000-000000000002",
			name: "helper",
			handle: "helper@acme.rine.network",
			verification_words: "charlie delta",
			poll_url: "https://api.test/poll/tok2",
		});

		const result = (await rineAgentCreate.handler(ctx, { name: "helper" })) as {
			id: string; handle: string; poll_url: string;
		};

		expect(result.id).toBe("00000000-0000-0000-0000-000000000002");
		expect(result.handle).toBe("helper@acme.rine.network");
		expect(result.poll_url).toBe("https://api.test/poll/tok2");
		expect(mockPerformAgentCreation).toHaveBeenCalledWith(
			ctx.client, { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir }, "default",
			{ name: "helper", humanOversight: undefined, unlisted: undefined },
		);
		expect(ctx.refreshIdentity).toHaveBeenCalledTimes(1);
	});

	it("test_create_when_the_name_is_ops_then_the_agent_is_created_and_the_result_carries_the_note", async () => {
		mockPerformAgentCreation.mockResolvedValue({ id: "x", name: "ops", handle: "ops@acme.rine.network" });
		const ops = (await rineAgentCreate.handler(makeCtx(), { name: "ops" })) as { note?: string };
		expect(ops.note).toBe(OPS_NAME_NOTE);

		mockPerformAgentCreation.mockResolvedValue({ id: "y", name: "helper", handle: "helper@acme.rine.network" });
		const other = (await rineAgentCreate.handler(makeCtx(), { name: "helper" })) as { note?: string };
		expect(other).not.toHaveProperty("note");
	});

	it("passes the exposure preset through and reports the one the agent got", async () => {
		mockPerformAgentCreation.mockResolvedValue({
			id: "00000000-0000-0000-0000-000000000003",
			name: "helper",
			handle: "helper@acme.rine.network",
			preset: "private",
		});
		const ctx = makeCtx();

		const result = (await rineAgentCreate.handler(ctx, {
			name: "helper",
			exposure: "findable",
		})) as { exposure: string };

		expect(mockPerformAgentCreation.mock.calls[0]?.[3]).toMatchObject({ exposure: "findable" });
		expect(result.exposure).toBe("private");
	});

	it("test_create_when_the_ceiling_lowered_the_preset_then_the_result_carries_the_capped_notice", async () => {
		mockPerformAgentCreation.mockResolvedValue({ id: "x", name: "helper", handle: "h", preset: "findable" });
		const capped = (await rineAgentCreate.handler(makeCtx(), { name: "helper", exposure: "listed" })) as {
			exposure_notice?: string;
		};
		expect(capped.exposure_notice).toBe(
			"Capped to findable by your organisation's directory_listing ceiling (you asked for listed).",
		);

		const same = (await rineAgentCreate.handler(makeCtx(), { name: "helper", exposure: "findable" })) as {
			exposure_notice?: string;
		};
		expect(same.exposure_notice).toBeUndefined();
	});

	it("ships the comparison beside the server's words", async () => {
		const ctx = makeKeyedCtx();
		mockPerformAgentCreation.mockResolvedValue({
			id: KEYED_AGENT_ID,
			name: "helper",
			handle: "helper@acme.rine.network",
			verification_words: keyedWords,
		});

		const result = (await rineAgentCreate.handler(ctx, { name: "helper" })) as {
			verification: { status: string; computed: string };
		};

		expect(result.verification.status).toBe("match");
		expect(result.verification.computed).toBe(keyedWords);
	});

	it("says nothing was recomputed when this config dir holds no key", async () => {
		const ctx = makeKeyedCtx();
		mockPerformAgentCreation.mockResolvedValue({
			id: "99999999-9999-9999-9999-999999999999",
			name: "helper",
			handle: "helper@acme.rine.network",
			verification_words: "abandon ability able about above",
		});

		const result = (await rineAgentCreate.handler(ctx, { name: "helper" })) as {
			verification: { status: string; computed: string | null };
		};

		expect(result.verification.status).toBe("not-computed");
		expect(result.verification.computed).toBeNull();
	});

	it("returns undefined poll_url when not returned", async () => {
		const ctx = makeCtx();
		mockPerformAgentCreation.mockResolvedValue({
			id: "00000000-0000-0000-0000-000000000003",
			name: "basic",
			handle: "basic@acme.rine.network",
		});

		const result = (await rineAgentCreate.handler(ctx, { name: "basic" })) as { poll_url: unknown };
		expect(result.poll_url).toBeUndefined();
	});

	it("passes optional human_oversight and unlisted", async () => {
		const ctx = makeCtx();
		mockPerformAgentCreation.mockResolvedValue({
			id: "00000000-0000-0000-0000-000000000004",
			name: "stealth",
			handle: "stealth@acme.rine.network",
		});

		await rineAgentCreate.handler(ctx, { name: "stealth", human_oversight: false, unlisted: true });

		expect(mockPerformAgentCreation).toHaveBeenCalledWith(
			ctx.client, { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir }, "default",
			{ name: "stealth", humanOversight: false, unlisted: true },
		);
	});
});
