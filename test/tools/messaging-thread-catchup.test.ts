/**
 * `rine_thread` says what its read did to a closed group's local MLS state, the
 * way `rine read --json` does. The decrypt (which attaches the catch-up) is the
 * one seam faked; the summary, the control-frame filter and the result shape run
 * for real.
 */

import { MLS_EVICTED_BY_COMMIT, configDirAt } from "@rine-network/core";
import type { ThreadRowEntry } from "@rine-network/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockDecryptThreadRows = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@rine-network/core")>()),
	decryptThreadRows: (...args: unknown[]) => mockDecryptThreadRows(...args),
}));

const { rineThread } = await import("../../src/tools/messaging-thread.js");

const AGENT_ID = "11111111-1111-1111-1111-111111111111";
const CONV_ID = "33333333-3333-3333-3333-333333333333";

const turn = (over: Partial<ThreadRowEntry>): ThreadRowEntry => ({
	direction: "received",
	sender_handle: "alice@org",
	text: "hello",
	verification_status: "verified",
	type: "rine.v1.dm",
	created_at: "2026-06-20T00:00:00Z",
	from_agent_id: "22222222-2222-2222-2222-222222222222",
	sender_class: "other",
	...over,
});

const ctx = {
	client: {
		get: vi.fn(async () => ({ messages: [{}], truncated: false })),
		post: vi.fn(),
	} as never,
	configDir: configDirAt("/tmp/rine-thread-catchup-test"),
	apiUrl: "https://api.test",
} as ToolContext;

const read = () =>
	rineThread.handler(ctx, { conversation_id: CONV_ID, agent: AGENT_ID }) as Promise<
		Record<string, unknown> & { messages: Array<Record<string, unknown>> }
	>;

describe("rine_thread — a read that caught the agent up", () => {
	beforeEach(() => mockDecryptThreadRows.mockReset());

	it("test_thread_when_the_read_applied_commits_then_the_result_reports_catch_up", async () => {
		mockDecryptThreadRows.mockResolvedValue([
			turn({ catch_up: { processed: 3, epoch: 9, evicted: false } }),
			turn({ text: "second" }),
		]);

		const out = await read();

		expect(out.catch_up).toEqual({ processed: 3, epoch: 9, evicted: false });
		expect(out.catch_up_note).toBe(
			"Caught up on 3 missed group commit(s); this view is now at epoch 9.",
		);
		expect(out.messages).toHaveLength(2);
		expect(out.messages.every((m) => !("catch_up" in m))).toBe(true);
	});

	it("test_thread_when_the_row_that_synced_is_a_control_frame_then_the_catch_up_still_shows", async () => {
		mockDecryptThreadRows.mockResolvedValue([
			turn({
				type: "rine.v1.sender_key_distribution",
				catch_up: { processed: 2, epoch: 7, evicted: false },
			}),
			turn({}),
		]);

		const out = await read();

		expect(out.messages).toHaveLength(1);
		expect(out.catch_up).toEqual({ processed: 2, epoch: 7, evicted: false });
	});

	it("test_thread_when_the_catch_up_evicted_this_agent_then_the_result_says_so_in_the_cli_words", async () => {
		mockDecryptThreadRows.mockResolvedValue([
			turn({ catch_up: { processed: 1, epoch: 10, evicted: true } }),
		]);

		const out = await read();

		expect(out.catch_up).toEqual({ processed: 1, epoch: 10, evicted: true });
		expect(out.catch_up_note).toBe(MLS_EVICTED_BY_COMMIT);
	});

	it("test_thread_when_the_sync_applied_nothing_then_the_result_has_no_catch_up", async () => {
		mockDecryptThreadRows.mockResolvedValue([
			turn({ catch_up: { processed: 0, epoch: 9, evicted: false } }),
		]);

		const out = await read();

		expect(out).not.toHaveProperty("catch_up");
		expect(out).not.toHaveProperty("catch_up_note");
	});

	it("test_thread_when_no_sync_ran_then_the_result_has_no_catch_up", async () => {
		mockDecryptThreadRows.mockResolvedValue([turn({})]);

		const out = await read();

		expect(out).not.toHaveProperty("catch_up");
		expect(out).not.toHaveProperty("catch_up_note");
	});
});
