// MCP x402 payment tool: rine_pay. Request/response-shaped (NO
// long-running watcher — a settlement watcher would hang the stdio transport,
// same rule as the relay in hooks.ts). rine_pay consumes a RECEIVED
// `rine.v1.x402_payment_required`, applies the wallet + spend policy via
// rine-core, and sends the signed `rine.v1.x402_payment` IN-THREAD (reply, so
// conversation_id is preserved). The settlement receipt arrives later as an
// ordinary inbox message (rine_read / rine_inbox / rine_thread) — this tool
// never blocks waiting for it.
//
// Every terminal branch returns a TYPED `status` (never throws for an expected
// refusal): the agent reasons over the outcome. Deny-by-default and all cap
// enforcement live in rine-core (`selectRequirement`); this tool only wires the
// message plane to it. No key material is ever returned.

import {
	ACTING_AGENT_HEADER,
	AdminTierUnavailableError,
	type MessageRead,
	type PaymentRequired,
	SpendPolicyMode,
	X402_MESSAGE_TYPE,
	isAutoPayable,
	loadPolicyWithTrust,
	paymentConfirmReason,
	readDailySpent,
	reserveSpend,
	selectRequirement,
	spendPolicyModeFromEnv,
	walletKeyExists,
} from "@rine-network/core";
import { sentResult } from "./messaging-hidden.js";
import { approvalRefusal } from "./pay-approval.js";
import { buildPaymentBody } from "./pay-build.js";
import {
	PAY_DESCRIPTION,
	payInputSchema,
	unknownArgumentRefusal,
} from "./payments-schema.js";
import { actingHeaders } from "./tool-actors.js";
import type { ToolDef } from "./types.js";
import { PAY_STATUS } from "./pay-status.js";
import { policyRefusal, quoteRefusal, readQuote } from "./x402-quote.js";

const rinePay: ToolDef = {
	name: "rine_pay",
	description: PAY_DESCRIPTION,
	// Read when listed, not when loaded: the server has parsed the environment by then.
	get inputSchema() {
		return payInputSchema(spendPolicyModeFromEnv());
	},
	async handler(ctx, p) {
		const mode = spendPolicyModeFromEnv();
		const unknown = unknownArgumentRefusal(mode, p);
		if (unknown) return unknown;
		const messageId = String(p.message_id);
		// The payer is read OUT of the quote below (`original.to_agent_id`), so
		// the read cannot name the actor from its arguments — hence the lazy rung
		// (`actingHeaders`, see its JSDoc in `tool-actors.ts`).
		const original = (await ctx.client.get(
			`/messages/${messageId}`,
			{},
			await actingHeaders(ctx, p),
		)) as MessageRead;

		if (original.type !== X402_MESSAGE_TYPE.PAYMENT_REQUIRED) {
			return {
				status: PAY_STATUS.NOT_PAYMENT_REQUIRED,
				detail: `Message ${messageId} is type '${original.type}', not ${X402_MESSAGE_TYPE.PAYMENT_REQUIRED}.`,
			};
		}

		// The payer is definitionally the recipient of the quote; the payee (who
		// gets the signed payment) is its sender. Mirrors rine_reply's routing.
		const agentId = original.to_agent_id;
		const recipientId = original.from_agent_id;
		if (!agentId || !recipientId) {
			throw new Error("Quote is missing sender/recipient — cannot pay.");
		}

		if (!walletKeyExists(ctx.configDir.path, agentId)) {
			return {
				status: PAY_STATUS.NO_WALLET,
				detail: `No wallet for agent ${agentId}. Create one with 'rine wallet create' before paying.`,
			};
		}

		let pr: PaymentRequired;
		try {
			pr = await readQuote(ctx, agentId, original, recipientId);
		} catch (err) {
			const refusal = quoteRefusal(err);
			if (refusal) return refusal;
			// Not a bad quote: the server cannot sign this read, and says so itself.
			if (err instanceof AdminTierUnavailableError) throw err;
			return {
				status: PAY_STATUS.NOT_PAYMENT_REQUIRED,
				detail: `Could not parse a PaymentRequired from ${messageId}: ${
					err instanceof Error ? err.message : String(err)
				}`,
			};
		}

		const read = await loadPolicyWithTrust(
			ctx.configDir.path,
			agentId,
			ctx.client,
			mode,
		);
		const policy = read.policy;
		const dailySpent = readDailySpent(ctx.configDir.path, agentId);

		let requirement: ReturnType<typeof selectRequirement>;
		try {
			requirement = selectRequirement(pr, policy, dailySpent);
		} catch (err) {
			const refusal = policyRefusal(err, true);
			if (refusal) return refusal;
			throw err;
		}

		// `policy` is non-null here (selectRequirement denies a null policy).
		if (p.auto_pay === true && policy && !isAutoPayable(policy, requirement)) {
			return {
				status: PAY_STATUS.ABOVE_AUTO_PAY_THRESHOLD,
				detail: `Quote exceeds autoPayThreshold (${policy.autoPayThreshold}). Re-run without auto_pay to authorise explicitly.`,
				requirement: {
					network: requirement.network,
					asset: requirement.asset,
					amount: requirement.amount,
					payTo: requirement.payTo,
				},
			};
		}

		// A re-pay goes through only when the call asks for it (default mode) or the
		// signed policy allows it (`SignedOnly`).
		const repay =
			mode === SpendPolicyMode.SignedOnly
				? policy?.allowRepay === true
				: p.allow_repay === true;
		const refused = await approvalRefusal(
			ctx,
			paymentConfirmReason(read, requirement, mode, { repay }),
			mode,
			{
				requirement,
				payeeAgentId: recipientId,
				payeeHandle: original.sender_handle,
			},
		);
		if (refused) return refused;

		const body = await buildPaymentBody(ctx, {
			pr,
			requirement,
			agentId,
			recipientId,
			quoteMessageId: messageId,
			emitMarker: p.emit_marker !== false,
		});

		// Last local act before transmit: reserve the spend under the cross-process
		// lock (re-runs the full policy against the fresh daily total; refuses a
		// same-message re-pay unless allow_repay). The debit is permanent — the send
		// below never refunds it. Reserve refusals map to their own typed statuses.
		try {
			await reserveSpend(ctx.configDir.path, agentId, policy, requirement, {
				messageId,
				force: repay,
			});
		} catch (err) {
			const refusal = policyRefusal(err, false);
			if (refusal) return refusal;
			throw err;
		}

		const sent = await ctx.client.post(`/messages/${messageId}/reply`, body, {
			[ACTING_AGENT_HEADER]: agentId,
		});

		return {
			status: PAY_STATUS.SUBMITTED,
			message: sentResult(sent),
			paid: {
				network: requirement.network,
				asset: requirement.asset,
				amount: requirement.amount,
				payTo: requirement.payTo,
			},
		};
	},
};

export const paymentTools: ToolDef[] = [rinePay];
