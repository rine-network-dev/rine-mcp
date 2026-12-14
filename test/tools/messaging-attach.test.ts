import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ACTING_AGENT_HEADER,
	AttachPathRefusedError,
	ReservedMessageTypeError,
	X402_MESSAGE_TYPE,
	configDirAt,
} from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareAttachments } from "../../src/tools/messaging-attach.js";
import type { ToolContext } from "../../src/tools/types.js";
import { fakeBlobServer } from "./attachments-support.js";

const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KOFI = { id: "11111111-1111-4111-8111-111111111111", handle: "kofi@acme.rine.network" };
const SEND = { to: KOFI, type: "rine.v1.dm" };

let root: string;

function ctxWith(client: unknown, elicit?: ToolContext["elicit"]): ToolContext {
	return {
		client: client as ToolContext["client"],
		configDir: configDirAt("/tmp/test"),
		ownerDir: "/tmp/test-owner",
		apiUrl: "https://api.test",
		refreshIdentity: vi.fn(),
		elicit,
	};
}

beforeEach(() => {
	root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-mcp-attach-")));
	vi.stubEnv("RINE_ATTACH_ROOTS", root);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	fs.rmSync(root, { recursive: true, force: true });
});

describe("prepareAttachments", () => {
	it("test_prepareAttachments_when_no_attachments_then_payload_is_unchanged", async () => {
		const { client, seen } = fakeBlobServer();
		const payload = { text: "hi" };
		const prepared = await prepareAttachments(ctxWith(client), AGENT, { payload }, SEND);
		expect(prepared).toEqual({ payload, fields: {} });
		expect(seen).toEqual([]);
	});

	it("test_prepareAttachments_when_text_item_then_rides_inline_with_no_blob_fields", async () => {
		const { client, seen } = fakeBlobServer();
		const prepared = await prepareAttachments(
			ctxWith(client),
			AGENT,
			{ payload: { text: "see notes" }, attachments: [{ name: "notes.txt", text: "hello" }] },
			SEND,
		);
		expect(prepared.fields).toEqual({});
		expect(prepared.payload).toMatchObject({
			text: expect.stringContaining("notes.txt"),
			attachments: [{ kind: "inline", name: "notes.txt", text: "hello" }],
		});
		expect(seen).toEqual([]);
	});

	it("test_prepareAttachments_when_binary_file_then_uploads_as_the_acting_agent", async () => {
		const { client, objects, seen } = fakeBlobServer();
		const bytes = Uint8Array.from([0xff, 0xfe, 0x00, 0x01, 0x80]);
		fs.writeFileSync(join(root, "data.bin"), bytes);
		const prepared = await prepareAttachments(
			ctxWith(client),
			AGENT,
			{ payload: { text: "data" }, attachments: [{ path: join(root, "data.bin") }] },
			SEND,
		);
		const [blobId] = [...objects.keys()];
		expect(prepared.fields.blob_ids).toEqual([blobId]);
		expect(prepared.fields.payload_schema).toEqual(expect.any(String));
		expect(prepared.payload).toMatchObject({ attachments: [{ kind: "blob", name: "data.bin", blob_id: blobId }] });
		expect(seen.filter((call) => call.verb === "post").map((call) => call.path)).toEqual([
			"/blobs",
			`/blobs/${blobId}/commit`,
		]);
		for (const call of seen) expect(call.headers).toEqual({ [ACTING_AGENT_HEADER]: AGENT });
	});

	it("test_prepareAttachments_when_path_is_outside_the_roots_then_refused_before_any_upload", async () => {
		const { client, seen } = fakeBlobServer();
		const outside = fs.mkdtempSync(join(tmpdir(), "rine-mcp-outside-"));
		try {
			fs.writeFileSync(join(outside, "other.txt"), "x");
			await expect(
				prepareAttachments(
					ctxWith(client),
					AGENT,
					{ payload: {}, attachments: [{ path: join(outside, "other.txt") }] },
					SEND,
				),
			).rejects.toBeInstanceOf(AttachPathRefusedError);
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
		expect(seen).toEqual([]);
	});

	it("test_prepareAttachments_when_message_is_an_x402_type_then_refused", async () => {
		const { client, seen } = fakeBlobServer();
		await expect(
			prepareAttachments(
				ctxWith(client),
				AGENT,
				{ payload: {}, attachments: [{ name: "a.txt", text: "x" }] },
				{ to: SEND.to, type: X402_MESSAGE_TYPE.PAYMENT },
			),
		).rejects.toBeInstanceOf(ReservedMessageTypeError);
		expect(seen).toEqual([]);
	});

	it.each([
		["a string", "a.txt"],
		["an item with both a path and a text", [{ path: "a", name: "a", text: "x" }]],
		["an item with neither", [{}]],
	])("test_prepareAttachments_when_attachments_is_%s_then_refused", async (_label, attachments) => {
		const { client } = fakeBlobServer();
		await expect(prepareAttachments(ctxWith(client), AGENT, { payload: {}, attachments }, SEND)).rejects.toThrow();
	});
});

describe("the first attachment to a recipient", () => {
	const params = { payload: {}, attachments: [{ name: "a.txt", text: "x" }] };

	it("test_prepareAttachments_when_person_declines_then_nothing_is_built", async () => {
		const { client } = fakeBlobServer();
		const elicit = vi.fn(async () => false);
		await expect(prepareAttachments(ctxWith(client, elicit), AGENT, params, SEND)).rejects.toThrow(/did not give it/);
		expect(elicit).toHaveBeenCalledOnce();
	});

	it("test_prepareAttachments_when_person_agrees_then_asked_once_per_recipient", async () => {
		const { client } = fakeBlobServer();
		const elicit = vi.fn(async () => true);
		const ctx = ctxWith(client, elicit);
		await prepareAttachments(ctx, AGENT, params, SEND);
		await prepareAttachments(ctx, AGENT, params, SEND);
		expect(elicit).toHaveBeenCalledOnce();
		await prepareAttachments(ctx, AGENT, params, { ...SEND, to: { id: "22222222-2222-4222-8222-222222222222", handle: "ama@acme.rine.network" } });
		expect(elicit).toHaveBeenCalledTimes(2);
	});

	it("test_prepareAttachments_when_the_same_recipient_is_spelled_differently_then_asked_once_and_shows_the_handle", async () => {
		const { client } = fakeBlobServer();
		const elicit = vi.fn(async () => true);
		const ctx = ctxWith(client, elicit);
		await prepareAttachments(ctx, AGENT, params, SEND);
		await prepareAttachments(ctx, AGENT, params, { ...SEND, to: { id: KOFI.id } });
		expect(elicit).toHaveBeenCalledOnce();
		expect(elicit.mock.calls[0]?.[0]).toContain(`${KOFI.handle} (${KOFI.id})`);
	});

	it("test_prepareAttachments_when_the_client_cannot_ask_then_it_proceeds", async () => {
		const { client } = fakeBlobServer();
		await expect(prepareAttachments(ctxWith(client), AGENT, params, SEND)).resolves.toMatchObject({ fields: {} });
	});
});
