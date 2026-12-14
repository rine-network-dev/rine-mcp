import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ACTING_AGENT_HEADER,
	type MessageDecryptResult,
	type MessageRead,
	buildAttachments,
	configDirAt,
} from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filesTools } from "../../src/tools/files.js";
import { decryptedRow, refusedRow } from "../../src/tools/messaging-row.js";
import type { ToolContext } from "../../src/tools/types.js";
import { fakeBlobServer } from "./attachments-support.js";

const openMessage = vi.hoisted(() => vi.fn());
vi.mock("../../src/tools/messaging-decrypt.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../src/tools/messaging-decrypt.js")>()),
	openMessage,
}));

const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MSG_ID = "11111111-1111-4111-8111-111111111111";
const BYTES = Uint8Array.from([0xff, 0xfe, 0x00, 0x01, 0x80]);

const save = filesTools.find((tool) => tool.name === "rine_attachment_save")!;
const usage = filesTools.find((tool) => tool.name === "rine_files_usage")!;

let data: string;

function ctxWith(client: unknown): ToolContext {
	return {
		client: client as ToolContext["client"],
		configDir: configDirAt("/tmp/test"),
		ownerDir: "/tmp/test-owner",
		apiUrl: "https://api.test",
		refreshIdentity: vi.fn(),
	};
}

/** A server holding one message with a binary blob and one inline file, opened as a trusted row. */
async function seeded(extra: Record<string, unknown> = {}) {
	const server = fakeBlobServer({
		[`/messages/${MSG_ID}`]: { id: MSG_ID },
		[`/agents/${AGENT}`]: { handle: "kofi" },
		...extra,
	});
	const built = await buildAttachments(
		server.client as never,
		[
			{ name: "data.bin", bytes: BYTES, inline: false },
			{ name: "notes.txt", bytes: new TextEncoder().encode("hello"), mediaType: "text/plain", inline: true },
		],
		{ payload: { text: "files" } },
	);
	const msg = {
		id: MSG_ID,
		blobs: built.blobIds.map((blob_id) => ({ blob_id, cipher_size: 0, state: "committed", reason: null, expires_at: null })),
	} as unknown as MessageRead;
	const result = { plaintext: JSON.stringify(built.payload), verified: true, verificationStatus: "verified" };
	openMessage.mockResolvedValue(decryptedRow(msg, result as MessageDecryptResult));
	server.seen.length = 0;
	return { ...server, msg };
}

beforeEach(() => {
	data = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-mcp-save-")));
	vi.stubEnv("XDG_DATA_HOME", data);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	openMessage.mockReset();
	fs.rmSync(data, { recursive: true, force: true });
});

const dirOf = () => join(data, "rine", "attachments", "kofi");

describe("rine_attachment_save", () => {
	it("test_rine_attachment_save_when_no_dir_then_saves_every_file_private_in_the_agents_folder", async () => {
		const { client } = await seeded();
		const out = (await save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT })) as {
			saved: { index: number; path: string; created: boolean }[];
		};
		expect(out.saved).toHaveLength(2);
		const [blob, inline] = out.saved;
		expect(fs.readFileSync(blob!.path)).toEqual(Buffer.from(BYTES));
		expect(fs.readFileSync(inline!.path, "utf8")).toBe("hello");
		for (const file of out.saved) {
			expect(file.path.startsWith(dirOf())).toBe(true);
			expect(fs.statSync(file.path).mode & 0o777).toBe(0o600);
		}
	});

	it("test_rine_attachment_save_when_saved_twice_then_second_call_writes_nothing", async () => {
		const { client } = await seeded();
		const call = () => save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT, index: 0 }) as Promise<{ saved: { created: boolean }[] }>;
		expect((await call()).saved[0]?.created).toBe(true);
		expect((await call()).saved[0]?.created).toBe(false);
	});

	it("test_rine_attachment_save_when_index_given_then_only_that_file_is_saved", async () => {
		const { client } = await seeded();
		const out = (await save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT, index: 1 })) as {
			saved: { index: number }[];
		};
		expect(out.saved.map((file) => file.index)).toEqual([1]);
		expect(fs.readdirSync(dirOf())).toHaveLength(1);
	});

	it("test_rine_attachment_save_when_index_is_unknown_then_refused", async () => {
		const { client } = await seeded();
		await expect(save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT, index: 9 })).rejects.toThrow(/no file 9/);
	});

	it("test_rine_attachment_save_when_dir_is_outside_the_roots_then_each_file_reports_an_error", async () => {
		const { client } = await seeded();
		const out = (await save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT, dir: "/etc/rine-save" })) as {
			saved: { error?: string }[];
		};
		expect(out.saved.map((file) => file.error)).toEqual([
			expect.stringContaining("RINE_ATTACH_ROOTS"),
			expect.stringContaining("RINE_ATTACH_ROOTS"),
		]);
		expect(fs.existsSync("/etc/rine-save")).toBe(false);
	});

	it("test_rine_attachment_save_when_dir_is_a_shell_autoload_folder_then_refused", async () => {
		const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-mcp-roots-")));
		vi.stubEnv("RINE_ATTACH_ROOTS", root);
		try {
			const { client } = await seeded();
			const out = (await save.handler(ctxWith(client), {
				message_id: MSG_ID,
				agent: AGENT,
				dir: join(root, ".zshrc.d"),
			})) as { saved: { error?: string }[] };
			expect(out.saved.every((file) => typeof file.error === "string")).toBe(true);
			expect(fs.existsSync(join(root, ".zshrc.d"))).toBe(false);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("test_rine_attachment_save_when_message_has_no_files_then_refused", async () => {
		const { client, msg } = await seeded();
		openMessage.mockResolvedValue(
			decryptedRow(msg, { plaintext: '{"text":"hi"}', verified: true, verificationStatus: "verified" } as MessageDecryptResult),
		);
		await expect(save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT })).rejects.toThrow(/no files/);
	});

	it("test_rine_attachment_save_when_row_stayed_sealed_then_refused", async () => {
		const { client, msg } = await seeded();
		openMessage.mockResolvedValue(refusedRow(msg, "failed" as never));
		await expect(save.handler(ctxWith(client), { message_id: MSG_ID, agent: AGENT })).rejects.toThrow(/could not be opened/);
		expect(fs.existsSync(dirOf())).toBe(false);
	});
});

describe("rine_files_usage", () => {
	it("test_rine_files_usage_when_called_then_returns_usage_and_sent_files_as_the_acting_agent", async () => {
		const { client, seen } = fakeBlobServer({
			"/org/files/usage": { used_bytes: 5, limit_bytes: 100 },
			"/blobs": { items: [{ blob_id: "b1", state: "committed" }], next_cursor: "c2" },
		});
		const out = await usage.handler(ctxWith(client), { agent: AGENT });
		expect(out).toMatchObject({
			usage: { used_bytes: 5, limit_bytes: 100 },
			sent: [{ blob_id: "b1" }],
			next_cursor: "c2",
		});
		for (const call of seen) expect(call.headers).toEqual({ [ACTING_AGENT_HEADER]: AGENT });
	});
});
