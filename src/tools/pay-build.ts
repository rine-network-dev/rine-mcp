// The signing half of rine_pay: the signed x402 payment, sealed to the payee, as
// the body of the in-thread reply.

import {
	type PaymentRequired,
	type PaymentRequirements,
	buildPaymentMessage,
	buildPaymentPayload,
	loadWalletKey,
	sealedX402Body,
} from "@rine-network/core";
import type { ToolContext } from "./types.js";

export interface PaymentBodyInput {
	pr: PaymentRequired;
	requirement: PaymentRequirements;
	/** The payer: the agent whose wallet signs. */
	agentId: string;
	/** The payee: the quote's sender, who the payment is sealed to. */
	recipientId: string;
	/** The answered quote's id, stamped into the SIGNED payload so the payee binds the payment to the one quote it authored (never the payer-echoed terms). */
	quoteMessageId: string;
	emitMarker: boolean;
}

/** The reply body carrying the signed payment, sealed for `recipientId`. */
export async function buildPaymentBody(
	ctx: ToolContext,
	input: PaymentBodyInput,
): Promise<Record<string, unknown>> {
	const walletKey = loadWalletKey(ctx.configDir.path, input.agentId);
	const payment = buildPaymentPayload(input.pr, input.requirement, walletKey, {
		quoteMessageId: input.quoteMessageId,
	});
	const built = buildPaymentMessage(payment, { emitMarker: input.emitMarker });
	return sealedX402Body(
		ctx.client,
		ctx.configDir.path,
		{ senderAgentId: input.agentId, recipientAgentId: input.recipientId },
		built,
	);
}
