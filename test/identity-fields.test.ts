import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigDir, ConfigDirSource } from "@rine-network/core";
import { afterEach, describe, expect, it } from "vitest";
import { identityFields } from "../src/tools/identity-fields.js";
import type { ToolContext } from "../src/tools/types.js";

let root: string;

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("identityFields on a bound project dir", () => {
	it("reports the store entry it reads from and the link it shows, under separate keys", () => {
		root = fs.mkdtempSync(join(tmpdir(), "rine-mcp-fields-"));
		const store = join(root, "store", "bot");
		const link = join(root, "work", ".rine");
		const ctx = {
			configDir: new ConfigDir(store, link, ConfigDirSource.Project),
			ownerDir: join(root, "owner"),
			agentOnlyRuntime: true,
		} as ToolContext;

		expect(identityFields(ctx, [])).toMatchObject({
			config_dir: store,
			config_dir_shown: link,
		});
	});
});
