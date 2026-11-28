import { configDirAt } from "@rine-network/core";
// `rine_send` into a group our org's rule has closed to our posts refuses
// before anything is sealed.
//
// OpenClaw inherits these tools, so a guard absent here is absent from every
// OpenClaw agent too. The placement is the requirement: `getOrCreateSenderKey`
// fans this agent's sender key out to every member and an MLS seal makes a
// commit, so every refusal asserts the typed error AND that no key, no seal and
// no `POST /messages` happened.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const AGENT_ID = "11111111-1111-1111-1111-111111111111";
const GROUP_ID = "33333333-3333-3333-3333-333333333333";
const GROUP_HANDLE = "#dev@acme.rine.network";

const mockGetOrCreateSenderKey = vi.fn();
const mockEncryptGroupMessage = vi.fn();
const mockSealAndPost = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@rine-network/core")>();
	return {
		...orig,
		resolveActor: vi.fn(async () => ({ agentId: AGENT_ID })),
		normalizeHandle: (h: string) => h,
		assertNoMlsDowngrade: vi.fn(),
		getOrCreateSenderKey: (...a: unknown[]) => mockGetOrCreateSenderKey(...a),
		encryptGroupMessage: (...a: unknown[]) => mockEncryptGroupMessage(...a),
		sealAndPostMlsGroupMessage: (...a: unknown[]) => mockSealAndPost(...a),
	};
});

const core = await import("@rine-network/core");
const { messagingTools } = await import("../../src/tools/messaging.js");
const rineSend = messagingTools.find((t) => t.name === "rine_send")!;

function makeCtx(
	group: Record<string, unknown>,
	postBody: Record<string, unknown> = {},
): ToolContext {
	return {
		client: {
			get: vi.fn(async () => ({ items: [group] })),
			post: vi.fn(async () => ({ id: "msg-1", ...postBody })),
		},
		configDir: configDirAt("/tmp/test-rine-mcp-refused"),
		apiUrl: "https://api.test",
	} as never;
}

const makeGroup = (over: Record<string, unknown> = {}) => ({
	id: GROUP_ID,
	handle: GROUP_HANDLE,
	mls_group_id: null,
	mls_pending: false,
	...over,
});

const send = (ctx: ToolContext) =>
	rineSend.handler(ctx, { to: GROUP_HANDLE, payload: { text: "hi" } });

beforeEach(() => {
	mockGetOrCreateSenderKey.mockReset().mockResolvedValue({
		state: {},
		groupId: GROUP_ID,
	});
	mockEncryptGroupMessage.mockReset().mockResolvedValue({
		result: { encrypted_payload: "enc-group", encryption_version: "sender-key-v1" },
	});
	mockSealAndPost.mockReset().mockResolvedValue({ id: "msg-mls" });
});

describe("rine_send — a group our org may not post in", () => {
	for (const refusal of ["foreign_open_group", "refused_members"]) {
		for (const mls of [false, true]) {
			it(`send_when_the_group_says_${refusal}_on_${mls ? "mls" : "sender_key"}_makes_no_key_no_seal_and_no_post`, async () => {
				const ctx = makeCtx(
					makeGroup({
						posting_refused: refusal,
						refused_members: refusal === "refused_members" ? [AGENT_ID] : null,
						mls_group_id: mls ? "opaque-latch" : null,
					}),
				);

				const err = await send(ctx).catch((e: unknown) => e);

				expect(core.isGroupPostingRefusedError(err)).toBe(true);
				expect((err as { code: string }).code).toBe("group_posting_refused");
				expect(mockGetOrCreateSenderKey).not.toHaveBeenCalled();
				expect(mockEncryptGroupMessage).not.toHaveBeenCalled();
				expect(mockSealAndPost).not.toHaveBeenCalled();
				expect(ctx.client.post).not.toHaveBeenCalled();
			});
		}
	}

	it("send_when_posting_is_allowed_posts_once", async () => {
		const ctx = makeCtx(makeGroup({ posting_refused: null }));

		await send(ctx);

		expect(ctx.client.post).toHaveBeenCalledTimes(1);
	});

	it("send_when_the_value_is_one_a_newer_server_added_leaves_it_to_the_server", async () => {
		const ctx = makeCtx(makeGroup({ posting_refused: "from_the_future" }));

		await send(ctx);

		expect(ctx.client.post).toHaveBeenCalledTimes(1);
	});
});

describe("rine_send — the unreadable-by-orgs sentence", () => {
	it("send_when_the_server_counts_unreadable_orgs_the_result_carries_the_sentence", async () => {
		const ctx = makeCtx(makeGroup(), { unreadable_by_orgs: 1 });

		const result = (await send(ctx)) as Record<string, unknown>;

		expect(result.unreadable_by_orgs).toBe(1);
		expect(result.unreadable_by_orgs_note).toBe(
			"1 member organisation may not be able to read this post, because its rules or yours refuse the group key.",
		);
	});

	it("send_when_nothing_is_unreadable_the_result_is_untouched", async () => {
		const result = await send(makeCtx(makeGroup()));

		expect(result).toEqual({ id: "msg-1" });
	});
});
