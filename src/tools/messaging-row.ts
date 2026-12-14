/**
 * The SHAPE of a message row the tools hand back, and the one function that
 * builds it from a decrypt that returned.
 *
 * Split from `messaging-decrypt.ts`, which now owns only the two openers — the
 * same cut the CLI made between `messages-read.ts` and `messages-read-decrypt.ts`:
 * deciding an envelope's fate is one job, saying what a row looks like once
 * decided is another. Everything here is reachable without a client, a config
 * dir or a key, which is the test for whether a line belongs on this side of it.
 */

// One statement per module, with the kinds inline. `SENDER_KEY_UNAVAILABLE_CODE`
// is imported as a TYPE because this file only ever reads it through `typeof`
// (`decrypt_error_code` below) — the value is never evaluated here. Under
// `verbatimModuleSyntax` a value import would emit a runtime import nothing uses,
// and a later line that does want the value fails as a compile error naming this
// import, not as anything at a distance.
import {
	a2aCleartextPayload,
	foldCatchUps,
	isA2aCleartext,
	isRefusedDecrypt,
	type CatchUpCarrier,
	type MessageDecryptResult,
	markA2aCleartext,
	reportedCatchUp,
	type A2aCleartextMark,
	type MessageRead,
	type SENDER_KEY_UNAVAILABLE_CODE,
	type ThreadCatchUp,
	type VerificationStatus,
} from "@rine-network/core";
import { type AttachmentFields, splitAttachments } from "./messaging-attachments.js";

/** A message row the tools got a verdict on: that verdict, plus the body when trusted. */
export type DecryptedRow = MessageRead &
	Partial<A2aCleartextMark> &
	// The payload's attachment manifest, kept out of `decrypted` (it holds blob keys).
	Partial<Pick<AttachmentFields, "untrusted_attachments" | "attachments_malformed">> &
	// What opening this row did to a closed group's local MLS state, as the
	// listing that holds it folds and reports it (`splitThreadCatchUp`).
	CatchUpCarrier & {
	/** Absent on a row that stayed sealed for the one explained cause. */
	verified?: boolean;
	verification_status?: VerificationStatus;
	decrypted?: unknown;
	/**
	 * Set only when this row is sealed under a sender key this agent holds no
	 * state for — the one refusal cause with a move for the reader to make.
	 * `openMessage` (one row asked for) sets this to the full four-clause
	 * sentence, earned because its one-shot recovery already ran and lost.
	 * `openInboxRow` (a page of rows) never affords that recovery, so it sets
	 * the honest un-earned sentence on the first row of the page carrying this
	 * cause and that sentence's own marker on every row after it — the same
	 * explain-once-then-mark render policy every other surface uses.
	 */
	decrypt_error?: string;
	/**
	 * The stable branch key beside {@link decrypt_error}: the imported
	 * {@link SENDER_KEY_UNAVAILABLE_CODE} when the one-shot recovery ran and
	 * confirmed the key is not coming, absent otherwise — including on
	 * `openInboxRow`'s un-earned sentence, which must never be mistaken for a
	 * verdict it did not check for.
	 *
	 * Typed as that constant rather than `string`, so the one value this field is
	 * allowed to carry is checked by the compiler instead of asserted in prose.
	 * A second cause earning a code widens this to a union, deliberately: every
	 * consumer branching on it is then told to consider the new arm.
	 */
	decrypt_error_code?: typeof SENDER_KEY_UNAVAILABLE_CODE;
};

/** A row the tools hand back: opened with a verdict, or still sealed. */
export type OpenedRow = MessageRead | DecryptedRow;

/**
 * The row shape for a refusal that withholds its content: the verdict rides
 * back and `decrypted` is absent, so nothing the row's authenticated sender did
 * not sign can reach the model.
 *
 * Shared by the two paths that produce one, which do NOT look alike from the
 * caller's side: the 1:1 decrypt RETURNS a `RefusedDecrypt` ({@link
 * decryptedRow}'s refused arm), and the group decrypt THROWS, so each opener's
 * own `catch` builds the row. One function, because {@link
 * rowAuthenticityFailure} (`rine-core`) reads `verification_status` and a copy that forgot to
 * set it would leave a forged row looking merely unreadable.
 */
export function refusedRow(
	msg: MessageRead,
	status: VerificationStatus,
): DecryptedRow {
	return { ...msg, verified: false, verification_status: status };
}

/**
 * One row shape for an opened message and for a 1:1 refusal. An authenticity
 * failure withholds the text — the model is never handed content the row's
 * server-authenticated sender did not sign — so the verdict rides back in its
 * place and `decrypted` is absent.
 *
 * A group decrypt that throws never arrives here — the caller's own `catch`
 * handles it. Most thrown causes seal the row with no verdict field, unchanged.
 * The one exception is the caller's job too: `openMessage` and
 * `openInboxRow` each recognise the no-sender-key cause in their own catch and
 * set `decrypt_error`/`decrypt_error_code` there, at their own tier — this
 * function never sees it either way.
 */
export function decryptedRow(
	msg: MessageRead,
	result: MessageDecryptResult,
): DecryptedRow {
	if (isRefusedDecrypt(result)) {
		return refusedRow(msg, result.verificationStatus);
	}
	return {
		...msg,
		...splitAttachments(JSON.parse(result.plaintext), msg),
		verified: result.verified,
		verification_status: result.verificationStatus,
		...reportedCatchUp(result),
	};
}

/** For the descriptions of the tools that open received mail or a transcript: where the catch-up shows up. */
export const CATCH_UP_NOTE =
	"A read that applied missed group commits leads with `catch_up_note`.";

/**
 * What opening these rows did to a closed group's local MLS state, folded into
 * ONE answer (`null` when nothing was applied). Taken from every opened row,
 * before any is dropped from the render: the row whose read ran the sync is
 * often a control frame the model never sees.
 */
export function rowsCatchUp(rows: readonly OpenedRow[]): ThreadCatchUp | null {
	return foldCatchUps(rows.map((row) => ("catch_up" in row ? row.catch_up : undefined)));
}

/**
 * A row that was never ciphertext, handed back as it arrived. An A2A cleartext message
 * additionally carries its posted parts as `decrypted`, flagged and never verified, so a
 * model reads the same body the Python clients give as plaintext.
 */
export function arrivedRow(msg: MessageRead): OpenedRow {
	if (!isA2aCleartext(msg)) return msg;
	return {
		...markA2aCleartext(msg),
		decrypted: a2aCleartextPayload(msg),
		verified: false,
		verification_status: "unverifiable",
	};
}

/**
 * Whether this row actually opened — the one POSITIVE fact a decided row
 * carries, and the only sound way to ask the question on this surface.
 *
 * 🔴 `!row.decrypt_error` is a different question, which is why it is not the
 * one asked. `openInboxRow` hands a row back **unchanged** — no `decrypted`
 * AND no `decrypt_error` — in three separate classes: this agent holds no key
 * material, the envelope is neither a 1:1 nor a group seal, and a thrown cause
 * that is not the recognised missing-sender-key one. So the `!decrypt_error`
 * idiom other surfaces use answers "readable" for three kinds of row that never
 * opened. `decrypted` is set by exactly one line — {@link decryptedRow}'s
 * opened arm, after the authenticity check has already passed — so it cannot
 * answer true for a row that stayed sealed or for one whose author was refused.
 */
export function rowOpened(row: OpenedRow): boolean {
	return "decrypted" in row;
}
