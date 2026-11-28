/**
 * The one place a row a tool returns learns who sent it: operator, an earlier
 * operator message, or another party.
 *
 * Every opener in `messaging-decrypt.ts` hands its row through {@link rowFramer}
 * on every arm, including a refused or unreadable one, so a `sender_class` or a
 * `notice` the server put on the row is overwritten and the sender's own
 * `rine.operator` field never reaches the model. The verdict comes from
 * `rine-core`'s classifier, the same function the wake path runs, so the two
 * cannot disagree about one message.
 */

import {
	type MessageDecryptResult,
	type OperatorContext,
	classifyShown,
	frameRow,
} from "@rine-network/core";
import type { OpenedRow } from "./messaging-row.js";
import type { ToolContext } from "./types.js";

/** What the classifier needs about this agent: the pin the host gave, and this call's acting agent. */
export function operatorContextFor(
	ctx: ToolContext,
	agentId: string,
): OperatorContext {
	return {
		pin: ctx.operator?.pin ?? null,
		selfAgentId: agentId,
		configDir: ctx.configDir.path,
		now: Date.now,
		warn: ctx.operator?.warn ?? (() => {}),
	};
}

/**
 * A function that frames one row of this call. `result` is the decrypt outcome
 * when the row opened or was refused, and absent for a row that stayed sealed.
 * Reading counts as showing the text, so a statement is used up here, except on a row
 * this surface renders as an invite or hides: those never show the sender's words, so
 * they are data and leave the statement for a row that does.
 */
export function rowFramer(
	ctx: ToolContext,
	agentId: string,
): (row: OpenedRow, result?: MessageDecryptResult) => Promise<OpenedRow> {
	const operator = operatorContextFor(ctx, agentId);
	return async (row, result) =>
		frameRow(
			row,
			await classifyShown(operator, row.type, {
				rowId: row.id,
				contextOnly: row.context_only,
				fromAgentId: row.from_agent_id ?? "",
				encryptionVersion: row.encryption_version ?? "",
				encryptedPayload: row.encrypted_payload ?? "",
				result: result ?? null,
				rendersText: true,
			}),
		);
}
