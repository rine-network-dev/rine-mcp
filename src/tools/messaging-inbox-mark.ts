/** The `rine_inbox` auto-mark: which rows of a listing are marked delivered. */

import { ACTING_AGENT_HEADER, isSettledRow } from "@rine-network/core";
import { type OpenedRow, rowOpened } from "./messaging-row.js";
import type { ToolContext } from "./types.js";

/**
 * The inbox listing's auto-mark: which rows of one page are marked delivered, and the mark.
 *
 * Only the rows this page could actually account for are marked. The mark is what takes a row
 * out of `?status=new`, `/poll` and SSE catch-up, and there is no un-mark route — so acking a
 * row that came back sealed spends the only remaining chance to open it, and an unattended
 * poller is never offered it again. Acking the whole page, readable or not, would let one
 * ordinary browse destroy retry eligibility for a message whose key material has not arrived
 * yet. A row that did not open therefore stays `new` and is listed again.
 *
 * 🔴 The two PERMANENT classes are deliberate exceptions, and both are marked even though
 * they did not open. Neither can ever change verdict, so leaving one `new` pins it at the
 * head of every future listing forever — the log/IO backlog a drain policy exists to prevent
 * — and it grows by one per such message with no verb here that can clear it. An
 * authenticity refusal is bytes a signature will never come to cover; a never-ciphertext row
 * (`rowNeverCiphertext`, core's `not-ciphertext` verdict) was not an envelope this build
 * opens in the first place, the live instance being the `encryption_version: "none"` row A2A
 * cleartext writes. Only the MAY-HEAL rows change behaviour: a key that has not arrived yet,
 * a config dir with no key material, an unclassified throw.
 *
 * The predicate is positive (`rowOpened`) rather than `!decrypt_error`, because
 * `openInboxRow` returns a row with NEITHER field in three classes that never opened — see
 * `rowOpened`'s own note. Core's `isSettledRow` asks the two permanent questions explicitly,
 * which is what keeps the remaining class from being decided by falling off the end of that list.
 *
 * A hidden row (key material) is never shown, but it is marked by the same rule as any other:
 * one that did not open and may heal stays `new`, because the sender key it carries is only
 * ingested by opening it, and an acked row stops being offered to the recovery scan.
 */
export async function markAccountedRows(
	ctx: ToolContext,
	agentId: string,
	rows: readonly OpenedRow[],
): Promise<void> {
	const ids = rows.filter((m) => isSettledRow(m, rowOpened(m))).map((m) => m.id);
	if (ids.length === 0) return;
	try {
		await ctx.client.markDelivered(agentId, ids, {
			[ACTING_AGENT_HEADER]: agentId,
		});
	} catch (e) {
		console.warn("Failed to mark messages as delivered:", e);
	}
}
