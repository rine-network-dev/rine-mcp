/**
 * `rine_read` takes `id` as an alias of `message_id`. The fetch is faked to stop at the
 * path it was asked for, which is all these cases need: which id the call reads.
 */

import { configDirAt } from "@rine-network/core";
import { describe, expect, it, vi } from "vitest";
import { tools } from "../../src/tools/index.js";
import type { ToolContext } from "../../src/tools/types.js";

const rineRead = tools.find((t) => t.name === "rine_read");
if (!rineRead) throw new Error("rine_read is not registered");

const AGENT_ID = "11111111-1111-1111-1111-111111111111";

/** The path `rine_read` fetched for these params. */
async function fetchedPath(params: Record<string, unknown>): Promise<string> {
	const get = vi.fn().mockRejectedValue(new Error("stop after fetch"));
	const ctx = {
		client: { get },
		configDir: configDirAt("/tmp/rine-read-alias-test"),
		apiUrl: "https://api.test",
	} as unknown as ToolContext;
	await expect(
		rineRead?.handler(ctx, { agent: AGENT_ID, ...params }),
	).rejects.toThrow();
	return String(get.mock.calls[0]?.[0]);
}

describe("rine_read id alias", () => {
	it("reads the message named by id when message_id is absent", async () => {
		expect(await fetchedPath({ id: "m-1" })).toBe("/messages/m-1");
	});

	it("prefers message_id when both are given", async () => {
		expect(await fetchedPath({ message_id: "m-1", id: "m-2" })).toBe(
			"/messages/m-1",
		);
	});

	it("refuses a call with neither in the words it always used", async () => {
		await expect(rineRead?.handler({} as ToolContext, {})).rejects.toThrow(
			"rine_read needs message_id",
		);
	});
});
