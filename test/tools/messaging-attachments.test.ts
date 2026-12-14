import { type MessageDecryptResult, type MessageRead, buildAttachments } from "@rine-network/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RAW_ATTACHMENTS, rawAttachments } from "../../src/tools/messaging-attachments.js";
import { decryptedRow } from "../../src/tools/messaging-row.js";
import { fakeBlobServer } from "./attachments-support.js";

const MSG_ID = "11111111-1111-4111-8111-111111111111";

function message(blobIds: string[] = []): MessageRead {
	return {
		id: MSG_ID,
		blobs: blobIds.map((blob_id) => ({ blob_id, cipher_size: 10, state: "committed", reason: null, expires_at: null })),
	} as unknown as MessageRead;
}

const opened = (payload: unknown): MessageDecryptResult =>
	({ plaintext: JSON.stringify(payload), verified: true, verificationStatus: "verified" }) as MessageDecryptResult;

async function inlinePayload(replaces?: { message_id: string; index: number }) {
	const { client } = fakeBlobServer();
	const built = await buildAttachments(
		client as never,
		[{ name: "n.txt", bytes: new TextEncoder().encode("hi"), mediaType: "text/plain", replaces }],
		{ payload: { text: "x" } },
	);
	return built.payload;
}

afterEach(() => vi.unstubAllGlobals());

async function withBlob() {
	const { client, objects } = fakeBlobServer();
	const built = await buildAttachments(
		client as never,
		[{ name: "data.bin", bytes: Uint8Array.from([0xff, 0xfe, 0x00]), inline: false }],
		{ payload: { text: "data" } },
	);
	return { built, blobIds: [...objects.keys()] };
}

describe("a received row's attachments", () => {
	it("test_decryptedRow_when_message_has_a_blob_then_no_key_reaches_the_json", async () => {
		const { built, blobIds } = await withBlob();
		const row = decryptedRow(message(blobIds), opened(built.payload));
		const json = JSON.stringify(row);
		const blob = built.entries[0] as unknown as { key: string; key_commit: string };
		expect(json).not.toContain(blob.key);
		expect(json).not.toContain(blob.key_commit);
		expect(row.untrusted_attachments).toMatchObject([
			{ index: 0, kind: "blob", name: "data.bin", size: 3, blob: { state: "committed" } },
		]);
		expect(JSON.stringify(row.decrypted)).not.toContain("attachments");
	});

	it("test_decryptedRow_when_row_is_spread_then_the_entries_survive_but_not_the_json", async () => {
		const { built, blobIds } = await withBlob();
		const row = decryptedRow(message(blobIds), opened(built.payload));
		const copy = { ...row, framed: true };
		expect(rawAttachments(copy)).toHaveLength(1);
		expect(Object.getOwnPropertySymbols(copy)).toContain(RAW_ATTACHMENTS);
		expect(JSON.stringify(copy)).not.toContain("key_commit");
	});

	it("test_decryptedRow_when_inline_file_then_its_text_is_shown_and_no_blob_view", async () => {
		const row = decryptedRow(message(), opened(await inlinePayload()));
		expect(row.untrusted_attachments).toMatchObject([{ index: 0, kind: "inline", name: "n.txt", text: "hi" }]);
		expect(row.untrusted_attachments?.[0]).not.toHaveProperty("blob");
	});

	it("test_decryptedRow_when_blob_is_not_granted_then_marked_granted_false", async () => {
		const { built } = await withBlob();
		const row = decryptedRow(message([]), opened(built.payload));
		expect(row.untrusted_attachments?.[0]).toMatchObject({ granted: false });
	});

	it("test_decryptedRow_when_manifest_is_malformed_then_nothing_of_it_is_shown", () => {
		const row = decryptedRow(message(), opened({ text: "x", attachments: [{ kind: "nope" }] }));
		expect(row.attachments_malformed).toEqual(expect.any(String));
		expect(row.untrusted_attachments).toBeUndefined();
		expect(rawAttachments(row)).toEqual([]);
		expect(JSON.stringify(row.decrypted)).not.toContain("nope");
	});

	it("test_decryptedRow_when_no_manifest_then_payload_is_untouched", () => {
		const row = decryptedRow(message(), opened({ text: "plain" }));
		expect(row.decrypted).toEqual({ text: "plain" });
		expect(row.untrusted_attachments).toBeUndefined();
		expect(row.attachments_malformed).toBeUndefined();
	});

	it("test_decryptedRow_when_file_replaces_one_then_it_shows_unresolved_until_read_looks_it_up", async () => {
		const row = decryptedRow(message(), opened(await inlinePayload({ message_id: MSG_ID, index: 0 })));
		expect(row.untrusted_attachments?.[0]?.replaces).toMatchObject({ replaces_unresolved: true });
	});
});
