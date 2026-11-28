/**
 * `rine_inbox` and `rine_read` say what opening mail did to a closed group's
 * local MLS state, in the sentence `rine read` prints, whatever the row that
 * ran the sync turned out to be. The group decrypt (which attaches the
 * catch-up) and the network are faked; the row builder, the fold, the hidden-
 * frame filter and the result shape run for real.
 */

import {
	MLS_EVICTED_BY_COMMIT,
	SENDER_KEY_DISTRIBUTION_TYPE,
	configDirAt,
} from "@rine-network/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockDecryptGroup = vi.fn();
const mockDecryptGroupWithRecovery = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@rine-network/core")>()),
	agentKeysExist: () => true,
	decryptGroupMessage: (...args: unknown[]) => mockDecryptGroup(...args),
	decryptGroupMessageWithRecovery: (...args: unknown[]) =>
		mockDecryptGroupWithRecovery(...args),
}));

const { inboxTools } = await import("../../src/tools/messaging-inbox.js");
const tool = (name: string) => {
	const found = inboxTools.find((t) => t.name === name);
	if (!found) throw new Error(`${name} is not registered`);
	return found;
};

const AGENT_ID = "11111111-1111-1111-1111-111111111111";
const NO_ESCROW = { drained: 0, published: 0 };

const message = (id: string, type = "rine.v1.dm") => ({
	id,
	type,
	from_agent_id: "22222222-2222-2222-2222-222222222222",
	group_id: "33333333-3333-3333-3333-333333333333",
	encrypted_payload: "sealed",
	encryption_version: "mls-v1",
	created_at: "2026-06-20T00:00:00Z",
});

const opened = (catchUp?: object) => ({
	plaintext: JSON.stringify({ text: "hello" }),
	senderKid: "kid",
	verified: true,
	verificationStatus: "verified",
	verifyingKey: null,
	...(catchUp ? { catchUp: { escrow: NO_ESCROW, ...catchUp } } : {}),
});

const ctxServing = (get: () => unknown) =>
	({
		client: {
			get: vi.fn(async () => get()),
			post: vi.fn(async () => ({})),
			markDelivered: vi.fn(async () => ({})),
		} as never,
		configDir: configDirAt("/tmp/rine-inbox-catchup-test"),
		apiUrl: "https://api.test",
	}) as ToolContext;

type Out = Record<string, unknown> & { items: Array<Record<string, unknown>> };

const inbox = (rows: ReturnType<typeof message>[]) =>
	tool("rine_inbox").handler(
		ctxServing(() => ({ items: rows, total: rows.length })),
		{ agent: AGENT_ID },
	) as Promise<Out>;

describe("rine_inbox — a page that caught the agent up", () => {
	beforeEach(() => mockDecryptGroup.mockReset());

	it("test_inbox_when_a_hidden_control_frame_ran_the_sync_then_the_page_still_reports_it_once", async () => {
		mockDecryptGroup
			.mockResolvedValueOnce(opened({ processed: 3, epoch: 9, evicted: false }))
			.mockResolvedValueOnce(opened());

		const out = await inbox([
			message("c1", SENDER_KEY_DISTRIBUTION_TYPE),
			message("m1"),
		]);

		expect(out.catch_up).toEqual({ processed: 3, epoch: 9, evicted: false });
		expect(out.catch_up_note).toBe(
			"Caught up on 3 missed group commit(s); this view is now at epoch 9.",
		);
		expect(Object.keys(out)[0]).toBe("catch_up");
		expect(out.items.map((i) => i.id)).toEqual(["m1"]);
		expect(out.items.every((i) => !("catch_up" in i))).toBe(true);
	});

	it("test_inbox_when_the_catch_up_evicted_this_agent_then_the_note_is_the_eviction_sentence", async () => {
		mockDecryptGroup.mockResolvedValueOnce(
			opened({ processed: 1, epoch: 10, evicted: true }),
		);

		const out = await inbox([message("m1")]);

		expect(out.catch_up_note).toBe(MLS_EVICTED_BY_COMMIT);
		expect(out.items[0]).not.toHaveProperty("catch_up");
	});

	it("test_inbox_when_the_syncs_applied_nothing_or_none_ran_then_the_page_has_neither", async () => {
		mockDecryptGroup
			.mockResolvedValueOnce(opened({ processed: 0, epoch: 9, evicted: false }))
			.mockResolvedValueOnce(opened());

		const out = await inbox([message("m1"), message("m2")]);

		expect(out).not.toHaveProperty("catch_up");
		expect(out).not.toHaveProperty("catch_up_note");
	});
});

describe("rine_read — what the read applied rides beside every row type", () => {
	beforeEach(() => mockDecryptGroupWithRecovery.mockReset());

	const read = (msg: ReturnType<typeof message>) =>
		tool("rine_read").handler(ctxServing(() => msg), {
			message_id: msg.id,
			agent: AGENT_ID,
		}) as Promise<Record<string, unknown>>;

	it("test_read_when_the_row_is_a_hidden_control_frame_then_catch_up_and_its_note_both_come", async () => {
		mockDecryptGroupWithRecovery.mockResolvedValueOnce(
			opened({ processed: 2, epoch: 7, evicted: false }),
		);

		const out = await read(message("c1", SENDER_KEY_DISTRIBUTION_TYPE));

		expect(out.catch_up).toEqual({ processed: 2, epoch: 7, evicted: false });
		expect(out.catch_up_note).toContain("Caught up on 2 missed group commit(s)");
		expect(out).not.toHaveProperty("decrypted");
	});

	it("test_read_when_the_retry_after_recovery_throws_then_the_sealed_row_still_reports_the_eviction", async () => {
		mockDecryptGroupWithRecovery.mockRejectedValueOnce(
			Object.assign(new Error("still unreadable"), {
				catchUp: { processed: 4, epoch: 12, evicted: true, escrow: NO_ESCROW },
			}),
		);

		const out = await read(message("m1"));

		expect(out.catch_up).toEqual({ processed: 4, epoch: 12, evicted: true });
		expect(out.catch_up_note).toBe(MLS_EVICTED_BY_COMMIT);
		expect(out).not.toHaveProperty("decrypted");
	});
});
