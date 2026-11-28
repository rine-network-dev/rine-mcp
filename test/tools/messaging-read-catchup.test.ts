/**
 * `rine_read` says what its read did to a closed group's local MLS state, in the
 * sentence `rine read` prints. The group decrypt (which attaches the catch-up)
 * and the network are faked; the row builder, the framing and the result shape
 * run for real.
 */

import { MLS_EVICTED_BY_COMMIT, configDirAt } from "@rine-network/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockDecryptGroupWithRecovery = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@rine-network/core")>()),
	agentKeysExist: () => true,
	decryptGroupMessageWithRecovery: (...args: unknown[]) =>
		mockDecryptGroupWithRecovery(...args),
}));

const { inboxTools } = await import("../../src/tools/messaging-inbox.js");
const rineRead = inboxTools.find((t) => t.name === "rine_read");
if (!rineRead) throw new Error("rine_read is not registered");

const AGENT_ID = "11111111-1111-1111-1111-111111111111";
const MESSAGE = {
	id: "44444444-4444-4444-4444-444444444444",
	type: "rine.v1.dm",
	from_agent_id: "22222222-2222-2222-2222-222222222222",
	group_id: "33333333-3333-3333-3333-333333333333",
	encrypted_payload: "sealed",
	encryption_version: "mls-v1",
	created_at: "2026-06-20T00:00:00Z",
};

const opened = (catchUp?: object) => ({
	plaintext: JSON.stringify({ text: "hello" }),
	senderKid: "kid",
	verified: true,
	verificationStatus: "verified",
	verifyingKey: null,
	...(catchUp ? { catchUp } : {}),
});

const ctx = {
	client: {
		get: vi.fn(async () => MESSAGE),
		post: vi.fn(async () => ({})),
	} as never,
	configDir: configDirAt("/tmp/rine-read-catchup-test"),
	apiUrl: "https://api.test",
} as ToolContext;

const read = () =>
	rineRead.handler(ctx, { message_id: MESSAGE.id, agent: AGENT_ID }) as Promise<
		Record<string, unknown>
	>;

const NO_ESCROW = { drained: 0, published: 0 };

describe("rine_read — a read that caught the agent up", () => {
	beforeEach(() => mockDecryptGroupWithRecovery.mockReset());

	it("test_read_when_the_read_applied_commits_then_the_result_reports_and_says_it", async () => {
		mockDecryptGroupWithRecovery.mockResolvedValue(
			opened({ processed: 3, epoch: 9, evicted: false, escrow: NO_ESCROW }),
		);

		const out = await read();

		expect(out.catch_up).toEqual({ processed: 3, epoch: 9, evicted: false });
		expect(out.catch_up_note).toBe(
			"Caught up on 3 missed group commit(s); this view is now at epoch 9.",
		);
		expect(out).not.toHaveProperty("encrypted_payload");
	});

	it("test_read_when_the_catch_up_evicted_this_agent_then_the_note_is_the_eviction_sentence", async () => {
		mockDecryptGroupWithRecovery.mockResolvedValue(
			opened({ processed: 1, epoch: 10, evicted: true, escrow: NO_ESCROW }),
		);

		const out = await read();

		expect(out.catch_up_note).toBe(MLS_EVICTED_BY_COMMIT);
	});

	it("test_read_when_the_sync_applied_nothing_then_the_result_has_neither", async () => {
		mockDecryptGroupWithRecovery.mockResolvedValue(
			opened({ processed: 0, epoch: 9, evicted: false, escrow: NO_ESCROW }),
		);

		const out = await read();

		expect(out).not.toHaveProperty("catch_up");
		expect(out).not.toHaveProperty("catch_up_note");
	});

	it("test_read_when_no_sync_ran_then_the_result_has_neither", async () => {
		mockDecryptGroupWithRecovery.mockResolvedValue(opened());

		const out = await read();

		expect(out).not.toHaveProperty("catch_up");
		expect(out).not.toHaveProperty("catch_up_note");
	});
});
