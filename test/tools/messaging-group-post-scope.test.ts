// `rine_send` into a group asks the host's scope before anything is sealed.
//
// A host that confines an agent's group posts sets `ctx.groupPostScope`. The decision is
// taken after the group is resolved and BEFORE the attachments upload and either seal, so
// every refusal asserts that neither seal ran. A resolver that throws is a refusal.

import { configDirAt } from "@rine-network/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupPostScope } from "../../src/tools/group-post-scope.js";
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
		getOrCreateSenderKey: (...a: unknown[]) => mockGetOrCreateSenderKey(...a),
		encryptGroupMessage: (...a: unknown[]) => mockEncryptGroupMessage(...a),
		sealAndPostMlsGroupMessage: (...a: unknown[]) => mockSealAndPost(...a),
		assertNoMlsDowngrade: () => {},
	};
});

const { messagingTools } = await import("../../src/tools/messaging.js");
const { GroupPostRefusedError } = await import("../../src/tools/group-post-scope.js");
const rineSend = messagingTools.find((t) => t.name === "rine_send")!;

const MLS_GROUP = { id: GROUP_ID, mls_group_id: "mls-1", mls_pending: false };
const SENDER_KEY_GROUP = { id: GROUP_ID, mls_group_id: null, mls_pending: false };

function makeCtx(
	group: Record<string, unknown>,
	groupPostScope?: (groupId: string) => GroupPostScope,
): ToolContext {
	return {
		client: {
			get: vi.fn(async () => ({ items: [group] })),
			post: vi.fn(async () => ({ id: "msg-1" })),
		},
		configDir: configDirAt("/tmp/test-rine-mcp-post-scope"),
		apiUrl: "https://api.test",
		groupPostScope,
	} as never;
}

function send(ctx: ToolContext): Promise<unknown> {
	return rineSend.handler(ctx, { to: GROUP_HANDLE, payload: { text: "hi" } });
}

function sealedNothing(): void {
	expect(mockSealAndPost).not.toHaveBeenCalled();
	expect(mockGetOrCreateSenderKey).not.toHaveBeenCalled();
	expect(mockEncryptGroupMessage).not.toHaveBeenCalled();
}

beforeEach(() => {
	mockGetOrCreateSenderKey.mockReset();
	mockEncryptGroupMessage.mockReset();
	mockSealAndPost.mockReset();
	mockGetOrCreateSenderKey.mockResolvedValue({ state: {}, groupId: GROUP_ID });
	mockEncryptGroupMessage.mockResolvedValue({
		result: { encrypted_payload: "enc", encryption_version: "sender-key-v1" },
	});
	mockSealAndPost.mockResolvedValue({ id: "msg-mls" });
});

describe("rine_send into a group with a host scope", () => {
	it("send_without_a_resolver_seals_unchanged", async () => {
		await send(makeCtx(MLS_GROUP));

		expect(mockSealAndPost).toHaveBeenCalledTimes(1);
		expect(mockSealAndPost.mock.calls[0]?.[4]).toEqual({});
	});

	it("send_when_scope_refuses_seals_nothing", async () => {
		const ctx = makeCtx(MLS_GROUP, () => "refuse");

		await expect(send(ctx)).rejects.toBeInstanceOf(GroupPostRefusedError);

		sealedNothing();
	});

	it("send_when_the_resolver_throws_refuses_and_seals_nothing", async () => {
		const ctx = makeCtx(MLS_GROUP, () => {
			throw new Error("config unreadable");
		});

		await expect(send(ctx)).rejects.toBeInstanceOf(GroupPostRefusedError);

		sealedNothing();
	});

	it("send_asks_the_scope_about_the_servers_group_id", async () => {
		const asked: string[] = [];
		await send(
			makeCtx(MLS_GROUP, (id) => {
				asked.push(id);
				return "any";
			}),
		);

		expect(asked).toEqual([GROUP_ID]);
	});

	it("send_to_an_mls_group_with_members_passes_them_to_the_seal", async () => {
		await send(makeCtx(MLS_GROUP, () => ({ members: ["agent-a", "agent-b"] })));

		expect(mockSealAndPost.mock.calls[0]?.[4]).toEqual({
			allowedMembers: ["agent-a", "agent-b"],
		});
	});

	it("send_to_an_mls_group_with_an_empty_member_list_still_passes_it_on", async () => {
		await send(makeCtx(MLS_GROUP, () => ({ members: [] })));

		expect(mockSealAndPost.mock.calls[0]?.[4]).toEqual({ allowedMembers: [] });
	});

	it("send_to_a_sender_key_group_with_members_refuses_the_sender_key_branch", async () => {
		const ctx = makeCtx(SENDER_KEY_GROUP, () => ({ members: ["agent-a"] }));

		await expect(send(ctx)).rejects.toBeInstanceOf(GroupPostRefusedError);

		sealedNothing();
	});

	it("send_to_a_sender_key_group_when_scope_is_sender_key_seals_it", async () => {
		await send(makeCtx(SENDER_KEY_GROUP, () => "senderKey"));

		expect(mockGetOrCreateSenderKey).toHaveBeenCalledTimes(1);
		expect(mockEncryptGroupMessage).toHaveBeenCalledTimes(1);
		expect(mockSealAndPost).not.toHaveBeenCalled();
	});

	it("send_to_an_mls_group_when_scope_is_sender_key_refuses", async () => {
		const ctx = makeCtx(MLS_GROUP, () => "senderKey");

		await expect(send(ctx)).rejects.toBeInstanceOf(GroupPostRefusedError);

		sealedNothing();
	});

	it("send_to_a_pending_mls_group_when_scope_is_sender_key_refuses", async () => {
		const pending = { id: GROUP_ID, mls_group_id: null, mls_pending: true };
		const ctx = makeCtx(pending, () => "senderKey");

		await expect(send(ctx)).rejects.toBeInstanceOf(GroupPostRefusedError);

		sealedNothing();
	});

	it("send_when_scope_is_any_seals_either_branch", async () => {
		await send(makeCtx(MLS_GROUP, () => "any"));
		await send(makeCtx(SENDER_KEY_GROUP, () => "any"));

		expect(mockSealAndPost).toHaveBeenCalledTimes(1);
		expect(mockGetOrCreateSenderKey).toHaveBeenCalledTimes(1);
	});
});
