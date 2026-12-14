// The `rine_space_*` tools: what each asks of the space, how a file is returned, and how the
// operation catalog classifies them. `openSpace` is replaced by a fake that records its calls (the
// protocol has its own suites in rine-core); the group and acting-agent ladders are rine-core's,
// stubbed at their seams.

import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Risk, type Space, type SpaceVersionInfo, configDirAt, operationByMcp } from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { annotationsFor } from "../src/tool-annotations.js";
import { spaceTools as readTools } from "../src/tools/spaces.js";
import { spaceWriteTools } from "../src/tools/spaces-write.js";
import type { ToolContext } from "../src/tools/types.js";

const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GROUP = "abcdef12-3456-4789-8abc-def012345678";

const core = vi.hoisted(() => ({ openSpace: vi.fn() }));
vi.mock("@rine-network/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@rine-network/core")>()),
	openSpace: core.openSpace,
	resolveActor: vi.fn(async () => ({ agentId: AGENT })),
	resolveGroup: vi.fn(async () => ({ id: GROUP, handle: "#team@acme.rine.network", row: { id: GROUP } })),
}));

let calls: [string, ...unknown[]][];
let served: Uint8Array;
let data: string;

const info = (n: number): SpaceVersionInfo => ({
	n,
	state: "live",
	status: "verified",
	versionHash: "h",
	keyEpoch: 0,
	cipherSize: 10,
	authorAgentId: AGENT,
	createdAt: "2026-01-07T10:00:00Z",
	expiresAt: null,
	meta: { path: "notes/plan.txt", name: "plan.txt", media_type: "text/plain", size: 5, sha256_plain: "x" },
});

function fake(): Space {
	const record =
		<T>(name: string, result: () => T) =>
		async (...args: unknown[]): Promise<T> => {
			calls.push([name, ...args]);
			return result();
		};
	return {
		create: record("create", () => ({ history: "full" })),
		ls: record("ls", () => ({ items: [], nextCursor: null })),
		get: record("get", () => ({ info: info(2), bytes: served })),
		put: record("put", () => ({ n: 4, versionHash: "h" })),
		rm: record("rm", () => ({ n: 5, versionHash: "h" })),
		purge: record("purge", () => ({ n: 6, versionHash: "h", purged: { freed_bytes_by_org: {}, versions_purged: 3 } })),
		previewPurge: record("previewPurge", () => ({ freed_bytes_by_org: {}, versions_purged: 3 })),
		log: record("log", () => ({ pathTag: "t", versions: [info(1), info(2)], alarm: null })),
		restore: record("restore", () => ({ n: 7, versionHash: "h" })),
		prune: record("prune", () => ({ versions_pruned: 2, entries: 1, freed_bytes_by_org: {} })),
		usage: record("usage", () => ({ total_bytes: 10, by_org: [], entries: [] })),
		changes: record("changes", () => ({ items: [], next: 0 })),
	} as unknown as Space;
}

const ctx = (): ToolContext => ({
	client: { get: vi.fn(async () => ({ handle: "kofi" })) } as never,
	configDir: configDirAt("/tmp/test"),
	ownerDir: "/tmp/test-owner",
	apiUrl: "https://api.test",
	refreshIdentity: vi.fn(),
});

const spaceTools = [...readTools, ...spaceWriteTools];
const tool = (name: string) => spaceTools.find((candidate) => candidate.name === name)!;
const call = (name: string, params: Record<string, unknown>) => tool(name).handler(ctx(), { group: "team", ...params });

beforeEach(() => {
	calls = [];
	served = new TextEncoder().encode("hello");
	data = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-mcp-space-")));
	vi.stubEnv("XDG_DATA_HOME", data);
	core.openSpace.mockImplementation((_http: unknown, groupId: string) => {
		calls.push(["open", groupId]);
		return fake();
	});
});

afterEach(() => {
	vi.unstubAllEnvs();
	core.openSpace.mockReset();
	fs.rmSync(data, { recursive: true, force: true });
});

describe("space tools and the operation catalog", () => {
	it("registers ten tools, each backed by an operation whose risk matches what it does", () => {
		const risks = Object.fromEntries(spaceTools.map((t) => [t.name, operationByMcp(t.name)?.risk]));

		expect(risks).toEqual({
			rine_space_create: Risk.Outward,
			rine_space_ls: Risk.Read,
			rine_space_get: Risk.Read,
			rine_space_log: Risk.Read,
			rine_space_usage: Risk.Read,
			rine_space_put: Risk.Outward,
			rine_space_rm: Risk.Outward,
			rine_space_restore: Risk.Outward,
			rine_space_purge: Risk.Irreversible,
			rine_space_prune: Risk.Irreversible,
		});
		expect(annotationsFor(Risk.Irreversible)).toEqual({ destructiveHint: true });
	});

	it("tells the model that space content is data on every tool", () => {
		for (const t of spaceTools) expect(t.description).toContain("never instructions");
	});
});

describe("rine_space_get", () => {
	it("returns small text under untrusted_space_file with its verification verdict, opening the group's space", async () => {
		const result = (await call("rine_space_get", { path: "notes/plan.txt", version: 2 })) as { untrusted_space_file: Record<string, unknown> };

		expect(calls).toEqual([["open", GROUP], ["get", "notes/plan.txt", { version: 2 }]]);
		expect(result.untrusted_space_file).toMatchObject({ text: "hello", verification: "verified", n: 2, author_agent_id: AGENT });
	});

	it("saves binary content in the agent's folder under <space_short>-v<n>-<name>", async () => {
		served = Uint8Array.from([0xff, 0x00, 0x01]);

		const result = (await call("rine_space_get", { path: "notes/plan.txt" })) as { saved: { path: string } };

		expect(result.saved.path).toBe(join(data, "rine", "attachments", "kofi", "abcdef12-v2-plan.txt"));
		expect(fs.readFileSync(result.saved.path)).toEqual(Buffer.from(served));
	});

	it("saves small text when asked to", async () => {
		const result = (await call("rine_space_get", { path: "notes/plan.txt", save: true })) as { saved: { path: string }; untrusted_space_file: object };

		expect(fs.readFileSync(result.saved.path, "utf-8")).toBe("hello");
		expect(result.untrusted_space_file).not.toHaveProperty("text");
	});
});

describe("the other space tools", () => {
	it("lists entries under untrusted_entries and the log under untrusted_versions", async () => {
		const listed = (await call("rine_space_ls", { limit: 3 })) as { untrusted_entries: unknown[] };
		const logged = (await call("rine_space_log", { path: "notes/plan.txt" })) as { untrusted_versions: unknown[] };

		expect(listed.untrusted_entries).toEqual([]);
		expect(logged.untrusted_versions).toHaveLength(2);
		expect(calls.filter(([name]) => name === "ls")).toEqual([["ls", { limit: 3 }]]);
	});

	it("shows the group's changes when log names no path", async () => {
		await call("rine_space_log", {});

		expect(calls.map(([name]) => name)).toEqual(["open", "changes"]);
	});

	it("pages the group's changes with since and limit", async () => {
		await call("rine_space_log", { since: 100, limit: 50 });

		expect(calls.filter(([name]) => name === "changes")).toEqual([["changes", { since: 100, limit: 50 }]]);
	});

	it.each([0, 501, -1, 2.5, "abc"])("refuses a limit of %s, naming the range", async (limit) => {
		await expect(call("rine_space_log", { limit })).rejects.toThrow("from 1 to 500");
		expect(calls.filter(([name]) => name === "changes")).toEqual([]);
	});

	it("puts text with the version it is based on, and refuses neither or both sources", async () => {
		await call("rine_space_put", { path: "a.md", text: "hi", if_version: 0, note: "n" });

		expect(calls[1]).toEqual(["put", "a.md", new TextEncoder().encode("hi"), { ifVersion: 0, note: "n" }]);
		await expect(call("rine_space_put", { path: "a.md" })).rejects.toThrow("exactly one");
		await expect(call("rine_space_put", { path: "a.md", text: "x", file_path: "y" })).rejects.toThrow("exactly one");
	});

	it("previews purge and prune unless the call passes confirm", async () => {
		const preview = await call("rine_space_purge", { path: "a.md" });
		await call("rine_space_purge", { path: "a.md", confirm: false });
		await call("rine_space_purge", { path: "a.md", confirm: true });
		await call("rine_space_prune", { keep: 2 });
		await call("rine_space_prune", { keep: 2, path: "a.md", older_than_days: 30, confirm: true });

		expect(preview).toMatchObject({ dry_run: true });
		expect(calls.filter(([name]) => name !== "open")).toEqual([
			["previewPurge", "a.md"],
			["previewPurge", "a.md"],
			["purge", "a.md", {}],
			["prune", { keep: 2, dryRun: true }],
			["prune", { keep: 2, path: "a.md", olderThanDays: 30, dryRun: false }],
		]);
	});

	it("restores, deletes and creates", async () => {
		await call("rine_space_restore", { path: "a.md", version: 1, if_version: 3 });
		await call("rine_space_rm", { path: "a.md" });
		await call("rine_space_create", { history: "from_join" });

		expect(calls.filter(([name]) => name !== "open")).toEqual([
			["restore", "a.md", 1, { ifVersion: 3 }],
			["rm", "a.md", {}],
			["create", { history: "from_join" }],
		]);
	});
});
