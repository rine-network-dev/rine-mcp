import type { GroupRead, RecipientTarget } from "@rine-network/core";

/**
 * The group row a group recipient resolved to.
 *
 * `RecipientTarget.row` is optional because ONE record describes both
 * namespaces — an agent answer has no row — and the record's fields are pinned
 * field-for-field against the Python twin (`RECIPIENT_RECORDS`,
 * `tests/test_client-server-contract_group0.py`), so the guarantee
 * `resolveRecipient` actually holds — a group answer always carries the row the
 * ladder read — cannot be written as a discriminated union without moving that
 * record on both stacks. Read through this rather than asserted with `!`: a
 * rung that ever stopped supplying the row would otherwise reach the crypto
 * layer as `undefined` and seal a message for nothing.
 */
export function groupRowOf(target: RecipientTarget): GroupRead {
	if (target.row) return target.row;
	throw new Error(
		`Group recipient '${target.spelling}' resolved without its group row — the recipient ladder must answer a group with the row it read.`,
	);
}
