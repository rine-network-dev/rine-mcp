// The person's yes that rine_pay asks for when the spend policy says a payment
// may not go ahead on its own (core `paymentConfirmReason`). The question goes
// from this server to the client's own interface (MCP elicitation): it is never
// a tool result, so the model neither reads it nor answers it, and the tool takes
// no argument that could. A client that cannot be asked is covered by the
// forced-prompt marker rine_pay carries in ListTools (`confirmClassesFor`).

import {
	PAY_CONFIRM_WHY,
	PayConfirm,
	type PaymentRequirements,
	SpendPolicyMode,
	identityHandle,
	requirementAmount,
} from "@rine-network/core";
import { PAY_STATUS } from "./pay-status.js";
import type { ToolContext } from "./types.js";

const MAX_SHOWN = 120;

/** Quote-supplied text as a person reads it: no control characters, bounded. */
export function plain(text: string): string {
	return text.replace(/\p{C}/gu, "").slice(0, MAX_SHOWN);
}

/** Who the quote came from, and what it asks, as shown to the person. */
export interface PayQuote {
	requirement: PaymentRequirements;
	payeeAgentId: string;
	payeeHandle?: string;
}

function question(reason: PayConfirm, quote: PayQuote): string {
	const { requirement: req } = quote;
	const payee =
		quote.payeeHandle === undefined
			? `agent ${plain(quote.payeeAgentId)}`
			: `${plain(identityHandle(quote.payeeHandle))} (agent ${plain(quote.payeeAgentId)})`;
	return [
		`An agent wants to pay a quote, and ${PAY_CONFIRM_WHY[reason]}.`,
		`Amount: ${plain(requirementAmount(req))} (atomic units)`,
		`Asset: ${plain(req.asset)}`,
		`Network: ${plain(req.network)}`,
		`Payee: ${payee}, wallet ${plain(req.payTo)}`,
		"Pay this quote?",
	].join("\n");
}

/** A payment that must not go ahead, as rine_pay returns it. */
export interface PayRefusal {
	status: typeof PAY_STATUS.DECLINED | typeof PAY_STATUS.POLICY_UNTRUSTED;
	detail: string;
}

/**
 * Whether the payment may go ahead: `undefined`, or the refusal to return. With
 * `reason` null nothing needs asking. Otherwise the person is asked through the
 * client. A client that cannot ask refuses an untrusted policy in every mode:
 * the forced-prompt marker is only a request a client may ignore, and an edited
 * policy file is exactly what it must not rest on. Under `SignedOnly` the
 * remaining reasons (above the auto-pay line, a re-pay) fall back to the marker.
 */
export async function approvalRefusal(
	ctx: ToolContext,
	reason: PayConfirm | null,
	mode: SpendPolicyMode,
	quote: PayQuote,
): Promise<PayRefusal | undefined> {
	if (reason === null) return undefined;
	if (ctx.elicit !== undefined) {
		if (await ctx.elicit(question(reason, quote))) return undefined;
		return {
			status: PAY_STATUS.DECLINED,
			detail:
				"The person this payment needed a yes from did not give it. Nothing was signed and nothing was spent.",
		};
	}
	if (reason !== PayConfirm.Untrusted && mode === SpendPolicyMode.SignedOnly) {
		return undefined;
	}
	return {
		status: PAY_STATUS.POLICY_UNTRUSTED,
		detail: `Payment refused (${reason}): ${PAY_CONFIRM_WHY[reason]}. Nothing was signed and nothing was spent.`,
	};
}
