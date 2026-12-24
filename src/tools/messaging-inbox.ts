/**
 * `rine_inbox` and `rine_read` — the two verbs that open received mail.
 *
 * Both decrypt through `messaging-decrypt.ts`; the inbox listing additionally
 * decides which rows it marks delivered.
 */

import type { MessageRead, PaginatedResponse } from "@rine-network/core";
import {
	ACTING_AGENT_HEADER,
	SENDER_KEY_NOT_RECOVERED_PREVIEW,
	ackAfterRead,
	catchUpFields,
	isSettledRow,
	senderKeyExplainer,
	withPeekHeader,
} from "@rine-network/core";
import { openInboxRow, openMessage } from "./messaging-decrypt.js";
import {
	INBOX_MARKS_NOTE,
	readNeedsContentNotice,
	renderInboxRows,
	renderReadResult,
	withContentNotice,
} from "./messaging-hidden.js";
import { ATTACHMENTS_NOTE } from "./messaging-attachments.js";
import { markAccountedRows } from "./messaging-inbox-mark.js";
import { withReplacesResolved } from "./messaging-replaces.js";
import {
	CATCH_UP_NOTE,
	type OpenedRow,
	rowOpened,
	rowsCatchUp,
} from "./messaging-row.js";
import {
	ACTING_AGENT_PARAM,
	actingAgent,
	withActorNote,
} from "./tool-actors.js";
import type { ToolDef } from "./types.js";

const rineInbox: ToolDef = {
	name: "rine_inbox",
	description:
		"List inbox messages, automatically decrypted and signature-verified. " +
		"An opened message includes `decrypted` (plaintext payload) and `verified` (signature check). " +
		"A message that stays sealed carries neither; one sealed under a sender key this agent " +
		"does not hold carries `decrypt_error` saying so, and `rine_read` on it goes looking for the key. " +
		`${INBOX_MARKS_NOTE} ` +
		`${ATTACHMENTS_NOTE} ` +
		`${CATCH_UP_NOTE} ` +
		"Defaults to `new`: messages no client of this agent has taken yet. " +
		"Next to a client that streams for this agent (the rine Claude Code plugin, `rine stream`), " +
		"`new` is usually empty; use `all` or `delivered`, which mark nothing.",
	inputSchema: {
		type: "object",
		properties: {
			agent: ACTING_AGENT_PARAM,
			status: {
				type: "string",
				description:
					"Filter by status: new, delivered, read, or all (default: new). " +
					"On `new` the messages this call settles (opens, finds sent in cleartext, or " +
					"refuses for a failed sender signature) are marked delivered, so a later " +
					"check returns only newer mail; a message it cannot decrypt stays `new`. " +
					"`delivered`, `read` and `all` re-read mail and mark nothing.",
				default: "new",
			},
			limit: {
				type: "number",
				description: "Max messages to return (default 10)",
			},
			cursor: {
				type: "string",
				description: "Pagination cursor from previous response",
			},
		},
	},
	async handler(ctx, p) {
		const acting = await actingAgent(ctx, p);
		const agentId = acting.agentId;

		const statusParam = (p.status as string) || "new";
		const params: Record<string, string | number | boolean> = {};
		if (statusParam !== "all") params.status = statusParam;
		if (p.limit) params.limit = Number(p.limit);
		if (p.cursor) params.cursor = String(p.cursor);

		const data = await ctx.client.get(`/agents/${agentId}/messages`, params, {
			[ACTING_AGENT_HEADER]: agentId,
		});
		const response = data as PaginatedResponse<MessageRead>;

		// One explainer for the whole page: the first unopenable row that is
		// sealed under a sender key this agent lacks says why in full, every
		// later one on this same page just marks it. An inbox page never
		// affords the recovery, so what it says in full is the un-earned sentence
		// — and the marker it repeats has to be that sentence's, not the earned
		// verdict's, or the page's first row and its rest disagree.
		const explain = senderKeyExplainer(SENDER_KEY_NOT_RECOVERED_PREVIEW);
		const opened: OpenedRow[] = [];
		for (const msg of response.items) {
			opened.push(await openInboxRow(ctx, agentId, msg, explain));
		}
		// Every row is open (and any key material in it ingested) before a hidden
		// one is dropped; hiding first would throw the key away unread. The mark
		// below reads the opened rows, not the rendered ones: rendering strips an
		// invite's `decrypted`, and a stripped row no longer reads as opened.
		const { items, hidden, carriesText } = renderInboxRows(opened);

		// 🔴 `new` ONLY, never `all`. On the `new` status this call IS the read — it
		// hands the model decrypted bodies and the mark is what stops them arriving
		// again. `all` is a browse over history, and marking there would consume
		// the unread mail sitting inside that history as a side effect: ask to see
		// everything, silently spend every row you had not read yet. `rine-mastra`
		// and `rine-eve` both return before marking on any non-`new` status and
		// both say so in their tool descriptions, and this surface matches them.
		if (statusParam === "new") {
			await markAccountedRows(ctx, agentId, opened);
		}

		// Led by what opening these rows did to a closed group's local MLS state,
		// folded over ALL of them (a hidden control frame is often the one whose
		// read ran the sync) and read from the rows, never from what was kept.
		const shown = {
			...catchUpFields(rowsCatchUp(opened)),
			...response,
			items,
			total: response.total - hidden.length,
		};
		return withActorNote(withContentNotice(shown, carriesText), acting);
	},
};

const rineRead: ToolDef = {
	name: "rine_read",
	description:
		"Read and decrypt a single message by ID. " +
		"Returns the full message with `decrypted` payload and `verified` signature status. " +
		`${ATTACHMENTS_NOTE} ` +
		`${CATCH_UP_NOTE} ` +
		INBOX_MARKS_NOTE,
	inputSchema: {
		type: "object",
		properties: {
			message_id: {
				type: "string",
				description: "Message UUID to read",
			},
			id: {
				type: "string",
				description:
					"Alias of message_id; message_id wins when both are given.",
			},
			agent: ACTING_AGENT_PARAM,
		},
		required: [],
	},
	async handler(ctx, p) {
		const messageId = p.message_id ?? p.id;
		if (messageId === undefined || messageId === null) {
			throw new Error("rine_read needs message_id");
		}
		const acting = await actingAgent(ctx, p);
		const agentId = acting.agentId;

		// Say which agent is reading, and read as a peek: the server would mark
		// the row at fetch, before any key has touched it, and has no way to
		// un-mark one. The mark is made below, once the row has settled.
		const msg = (await ctx.client.get(
			`/messages/${String(messageId)}`,
			{},
			withPeekHeader({ [ACTING_AGENT_HEADER]: agentId }, true),
		)) as MessageRead;

		const opened = await withReplacesResolved(
			ctx,
			agentId,
			await openMessage(ctx, agentId, msg),
		);
		const failure = await ackAfterRead(ctx.client, agentId, [msg.id], {
			settled: isSettledRow(opened, rowOpened(opened)),
		});
		const shown = withContentNotice(
			renderReadResult(opened),
			readNeedsContentNotice(opened),
		);
		return withActorNote(
			failure === null
				? shown
				: {
						...shown,
						mark_delivered_warning: `Read succeeded but the message could not be marked delivered (${failure.message}); it stays new.`,
					},
			acting,
		);
	},
};

export const inboxTools: ToolDef[] = [rineInbox, rineRead];
