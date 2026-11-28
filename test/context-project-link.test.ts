import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordBoundDir, writeIdentityFile } from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServerContext } from "../src/context.js";
import { identityBanner } from "../src/identity-banner.js";
import { identityFields } from "../src/tools/identity-fields.js";

let root: string;
let store: string;
let link: string;

beforeEach(() => {
	root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-mcp-link-")));
	const home = join(root, "home");
	store = join(home, ".config", "rine-ids", "bot");
	fs.mkdirSync(store, { recursive: true, mode: 0o700 });
	fs.writeFileSync(join(store, "profiles.json"), "{}");
	writeIdentityFile(store, { home: store, created_at: "2026-11-21T00:00:00Z" });
	const work = join(root, "work");
	fs.mkdirSync(work);
	link = join(work, ".rine");
	vi.stubEnv("HOME", home);
	vi.stubEnv("RINE_CONFIG_DIR", "");
	vi.stubEnv("CLAUDE_PROJECT_DIR", "");
	vi.stubEnv("RINE_OWNER_DIR", join(root, "owner"));
	delete process.env.RINE_CONFIG_DIR;
	delete process.env.CLAUDE_PROJECT_DIR;
	vi.spyOn(process, "cwd").mockReturnValue(work);
	fs.symlinkSync(store, link, "dir");
	recordBoundDir(link);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	fs.rmSync(root, { recursive: true, force: true });
});

describe("a server started in a project with a bound .rine link", () => {
	it("reads its files from the store entry and shows the link", () => {
		const { ctx } = createServerContext();

		expect(ctx.configDir.path).toBe(store);
		expect(identityFields(ctx, [])).toMatchObject({ config_dir: store, config_dir_shown: link });
		expect(identityBanner(ctx)[0]).toBe(`rine-mcp: identity ${link} (project)`);
	});
});
