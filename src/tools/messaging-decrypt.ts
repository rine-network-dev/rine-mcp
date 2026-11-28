/**
 * Which decrypt a message row takes, and what a caller is handed when it will
 * not open.
 *
 * Split out of `messaging.ts` because deciding an envelope's fate is a separate
 * job from defining the tool surface, and both `rine_inbox` and `rine_read`
 * need the same decision. The row's SHAPE is a third job and lives in
 * `messaging-row.ts`. They keep two different group decrypts on purpose: a
 * single-row read can afford the one-shot sync recovery, an inbox page cannot.
 *
 * On any refusal the row goes back still sealed — a model handed content whose
 * signature did not check out has no way to tell it should not act on it. One
 * cause is the exception: a group message sealed under a sender key this agent
 * does not hold has something for the reader to do about it, so it stays sealed
 * but now says why. Every other cause is unchanged — sealed, silent, no
 * verdict field.
 */

import type { MessageRead, SenderKeyExplainer } from "@rine-network/core";
import {
	SINGLE_MESSAGE_READ_REMEDY,
	agentKeysExist,
	asSenderKeyUnavailable,
	decryptGroupMessage,
	decryptGroupMessageWithRecovery,
	decryptMessage,
	groupAuthenticityStatus,
	ingestSenderKeyDistribution,
	isDirectEnvelope,
	isGroupEnvelope,
	recoveredCatchUp,
	senderKeyNotRecoveredMessage,
	unknownSenderKeyId,
} from "@rine-network/core";
import {
	type OpenedRow,
	arrivedRow,
	decryptedRow,
	refusedRow,
} from "./messaging-row.js";
import { rowFramer } from "./messaging-operator.js";
import type { ToolContext } from "./types.js";

/**
 * Open one inbox row, or hand it back sealed.
 *
 * `from_agent_id` is the sender the server authenticated; the envelope's own
 * claim of authorship is checked against it. A row listed without one is
 * returned still encrypted rather than opened on trust.
 *
 * `explain` is the ONE explainer for the whole `rine_inbox` page this row
 * belongs to — created once by the caller and threaded through every row, so
 * an unopenable page says the no-sender-key cause on its first such row and
 * marks the rest, instead of repeating a paragraph per row.
 */
export async function openInboxRow(
	ctx: ToolContext,
	agentId: string,
	msg: MessageRead,
	explain: SenderKeyExplainer,
): Promise<OpenedRow> {
	const frame = rowFramer(ctx, agentId);
	try {
		if (
			isDirectEnvelope(msg) &&
			agentKeysExist(ctx.configDir.path, agentId) &&
			msg.from_agent_id
		) {
			const result = await decryptMessage(
				ctx.configDir.path,
				agentId,
				msg.encrypted_payload,
				ctx.client,
				msg.from_agent_id,
				undefined,
				msg.created_at,
			);
			ingestSenderKeyDistribution(ctx.configDir.path, agentId, msg.type, result);
			return frame(decryptedRow(msg, result), result);
		}
		if (
			isGroupEnvelope(msg) &&
			agentKeysExist(ctx.configDir.path, agentId) &&
			msg.group_id &&
			msg.from_agent_id
		) {
			const result = await decryptGroupMessage(
				ctx.configDir.path,
				agentId,
				msg.group_id,
				msg.encrypted_payload,
				ctx.client,
				msg.from_agent_id,
				msg.created_at,
			);
			return frame(decryptedRow(msg, result), result);
		}
		return frame(arrivedRow(msg));
	} catch (err) {
		// 🔴 A forged GROUP row lands here, not in `decryptedRow`: the 1:1 decrypt
		// reports an authenticity refusal, the group decrypt throws it. So this
		// question has to be asked of the error, or the row goes back unchanged —
		// looking merely unreadable, which is what the caller's ack filter reads
		// as "keep it `new` and list it again". Those bytes can never come to
		// verify, so that is forever, at the head of every future listing.
		const thrown = (row: OpenedRow) => frame({ ...row, ...recoveredCatchUp(err) });
		const forged = groupAuthenticityStatus(err);
		if (forged !== null) return thrown(refusedRow(msg, forged));
		// `decryptGroupMessage` never affords the one-shot recovery `openMessage`
		// gets, so a missing key here has not had recovery's turn — the honest
		// sentence names the cause without claiming a fetch that did not happen,
		// and carries no `decrypt_error_code` (that field means the verdict
		// already ran and lost). It is still the no-sender-key cause, so it is
		// tiered: full sentence on this page's first such row, the explainer's
		// marker after, and the remedy is the narrower read this surface ships.
		const missingKeyId = unknownSenderKeyId(err);
		if (missingKeyId !== null) {
			return thrown({
				...msg,
				decrypt_error: explain(
					senderKeyNotRecoveredMessage(missingKeyId, SINGLE_MESSAGE_READ_REMEDY),
				).line,
			});
		}
		return thrown(msg);
	}
}

/**
 * Open one message fetched by ID, or hand it back sealed.
 *
 * Unlike the inbox page this affords the one-shot sync recovery on the group
 * path: a single row is worth a round trip, a page of them is not. One row was
 * asked for, so a no-sender-key refusal renders in full — there is no second
 * row for it to repeat itself on (the SINGLE tier).
 */
export async function openMessage(
	ctx: ToolContext,
	agentId: string,
	msg: MessageRead,
): Promise<OpenedRow> {
	const frame = rowFramer(ctx, agentId);
	if (!agentKeysExist(ctx.configDir.path, agentId)) return frame(arrivedRow(msg));
	// Without the sender the server authenticated there is nothing to check the
	// envelope's claim of authorship against, so the message stays sealed.
	const fromAgentId = msg.from_agent_id;
	if (!fromAgentId) return frame(arrivedRow(msg));

	try {
		if (isDirectEnvelope(msg)) {
			const result = await decryptMessage(
				ctx.configDir.path,
				agentId,
				msg.encrypted_payload,
				ctx.client,
				fromAgentId,
				undefined,
				msg.created_at,
			);
			ingestSenderKeyDistribution(ctx.configDir.path, agentId, msg.type, result);
			return frame(decryptedRow(msg, result), result);
		}
		if (isGroupEnvelope(msg) && msg.group_id) {
			const result = await decryptGroupMessageWithRecovery(
				ctx.client,
				ctx.configDir.path,
				agentId,
				msg.group_id,
				msg.encrypted_payload,
				fromAgentId,
				msg.created_at,
			);
			return frame(decryptedRow(msg, result), result);
		}
	} catch (err) {
		// Same asymmetry as the inbox opener: a forged group row arrives as a
		// throw. The caller marks the row only if it settles, so what is at
		// stake is what the model is TOLD: no verdict field reads as "could not
		// open it", where the 1:1 path says "refused" - one message, two answers.
		// A failure after the recovery sync keeps what that sync did (`thrown`).
		const thrown = (row: OpenedRow) => frame({ ...row, ...recoveredCatchUp(err) });
		const forged = groupAuthenticityStatus(err);
		if (forged !== null) return thrown(refusedRow(msg, forged));
		// The one-shot recovery above has already had its turn, so a recognised
		// cause here is a verdict, not a symptom: the sentence is earned and
		// carries the code that says so. Every other cause returns the row
		// sealed with no verdict field, exactly as before.
		const unavailable = asSenderKeyUnavailable(err, msg.group_id ?? undefined);
		if (unavailable) {
			return thrown({
				...msg,
				decrypt_error: unavailable.message,
				decrypt_error_code: unavailable.code,
			});
		}
		return thrown(arrivedRow(msg));
	}
	return frame(arrivedRow(msg));
}
