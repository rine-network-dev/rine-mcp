import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigDir, ConfigDirSource, writeIdentityFile } from "@rine-network/core";
import { afterEach, describe, expect, it } from "vitest";
import { identityBanner } from "../src/identity-banner.js";
import type { ToolContext } from "../src/tools/types.js";

let dir: string;

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function ctxFor(configDir: string): ToolContext {
	return {
		configDir: new ConfigDir(configDir, configDir, ConfigDirSource.Project),
	} as ToolContext;
}

describe("identityBanner", () => {
	it("names the dir and its source on one line", () => {
		dir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-banner-"));
		expect(identityBanner(ctxFor(dir))).toEqual([`rine-mcp: identity ${dir} (project)`]);
	});

	it("adds a warning line when the dir is a copy", () => {
		dir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-banner-"));
		writeIdentityFile(dir, {
			home: "/elsewhere/.rine",
			handle: "bot@acme",
			created_at: "2026-11-20T00:00:00Z",
		});

		const lines = identityBanner(ctxFor(dir));

		expect(lines).toHaveLength(2);
		expect(lines[1]).toContain("warning");
		expect(lines[1]).toContain("/elsewhere/.rine");
	});

	it("prints the link and never the store path for a bound dir, in the copy warning too", () => {
		dir = fs.mkdtempSync(join(tmpdir(), "rine-mcp-banner-"));
		const store = join(dir, "store");
		const link = join(dir, "work", ".rine");
		fs.mkdirSync(store);
		writeIdentityFile(store, {
			home: join(store, "elsewhere"),
			handle: "bot@acme",
			created_at: "2026-11-20T00:00:00Z",
		});
		const ctx = {
			configDir: new ConfigDir(store, link, ConfigDirSource.Project),
		} as ToolContext;

		const text = identityBanner(ctx).join("\n");

		expect(text).toContain(link);
		expect(text).toContain(join(link, "elsewhere"));
		expect(text).not.toContain(store);
	});
});
