/**
 * Whether an attachment that says it replaces an earlier one is a supersession.
 *
 * Only a file from the same sender replaces another, so a read looks the earlier message up and
 * compares the senders the server authenticated. A message that cannot be read leaves the claim
 * unresolved, which is how a listing shows every claim. A message whose signature did not verify
 * looks nothing up: its sender is not established.
 */

import type { MessageRead } from "@rine-network/core";
import { ACTING_AGENT_HEADER, replacedMessageIds, resolveReplaces, withPeekHeader } from "@rine-network/core";
import type { OpenedRow } from "./messaging-row.js";
import type { ToolContext } from "./types.js";

/** `row` with every `replaces` claim of its attachments resolved against the messages they name. */
export async function withReplacesResolved(
	ctx: ToolContext,
	agentId: string,
	row: OpenedRow,
): Promise<OpenedRow> {
	const shown = "untrusted_attachments" in row ? row.untrusted_attachments : undefined;
	if (shown === undefined || !shown.some((attachment) => attachment.replaces !== undefined)) return row;
	const named = replacedMessageIds(
		shown.map((attachment) => attachment.replaces),
		{ verified: "verified" in row && row.verified === true },
	);
	const senders = new Map(
		await Promise.all(
			named.map(async (id): Promise<[string, string | null]> => {
				try {
					const earlier = (await ctx.client.get(
						`/messages/${id}`,
						{},
						withPeekHeader({ [ACTING_AGENT_HEADER]: agentId }, true),
					)) as MessageRead;
					return [id, earlier.from_agent_id ?? null];
				} catch {
					return [id, null];
				}
			}),
		),
	);
	const current = row.from_agent_id;
	return {
		...row,
		untrusted_attachments: shown.map((attachment) => {
			const { replaces } = attachment;
			if (replaces === undefined) return attachment;
			const earlier = senders.get(replaces.message_id) ?? null;
			const view = resolveReplaces(
				current ?? "",
				current === undefined || earlier === null ? null : { sender_agent_id: earlier },
			);
			return { ...attachment, replaces: { message_id: replaces.message_id, index: replaces.index, ...view } };
		}),
	};
}
