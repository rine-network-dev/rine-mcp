// The rine_pay tool's description and input schema. Under
// `RINE_SPEND_POLICY=signed` the schema drops the two arguments a model could use
// to loosen the payment rules (`auto_pay`, `allow_repay`): the signed policy
// decides both, never the caller.

import { SpendPolicyMode } from "@rine-network/core";
import { PAY_STATUS } from "./pay-status.js";

/** The arguments only a default-mode call may pass; a signed policy owns what they would set. */
export const POLICY_OWNED_ARGS = ["auto_pay", "allow_repay"] as const;

export const PAY_DESCRIPTION =
	"Pay a received x402 payment request (rine.v1.x402_payment_required) " +
	"in-thread. Decrypts the quote, selects an acceptable requirement under " +
	"the agent's local spend policy (deny-by-default), signs an EIP-3009 " +
	"stablecoin authorisation with the agent's wallet, and sends the signed " +
	"rine.v1.x402_payment back in the same conversation, stamping the quote's " +
	"message-id into the signed payload so the payee can bind settlement to this " +
	"exact quote. The spend is reserved " +
	"under a cross-process lock as the last act before the send (fail-closed: " +
	"the debit stands even if the send then fails, and there is no refund). " +
	"Returns a typed `status` — `payment-submitted` on success, or `no-wallet` / " +
	"`not-payment-required` / `policy-refused` / `above-auto-pay-threshold` / " +
	"`already-paid` / `wallet-busy` / `inauthentic-quote` (the quote's envelope was " +
	"not signed by the agent the server authenticated as its sender — nothing is " +
	"signed and nothing is spent) / `sender-unverifiable` (the sender's signing key " +
	"could not be read, so the quote could not be checked — nothing is signed and " +
	"nothing is spent; retry later) / `declined` (the person the payment needed a " +
	"yes from did not give it — nothing is spent; do not retry) / `policy-untrusted` " +
	"(the spend policy on disk cannot be trusted and no one could be asked — " +
	"nothing is spent) / `unknown-argument` (the call named an argument this " +
	"server does not take). It does NOT wait for settlement: the receipt " +
	"arrives later as an ordinary inbox message (read it with rine_read / " +
	"rine_inbox / rine_thread).";

const POLICY_OWNED_PROPERTIES = {
	auto_pay: {
		type: "boolean",
		description:
			"If true, pay ONLY when the quote is at/below the policy's " +
			"autoPayThreshold; otherwise return `above-auto-pay-threshold` " +
			"without paying. Default false (an explicit rine_pay call is the " +
			"authorisation, still bounded by the spend caps).",
	},
	allow_repay: {
		type: "boolean",
		description:
			"If true, re-pay a quote already paid today, bypassing the " +
			"once-per-message guard (a deliberate second, permanent debit). " +
			"Default false — a repeat pay of the same message_id returns " +
			"`already-paid` without spending.",
	},
} as const;

/** The `rine_pay` input schema for `mode`. */
export function payInputSchema(mode: SpendPolicyMode): Record<string, unknown> {
	return {
		type: "object",
		properties: {
			message_id: {
				type: "string",
				description:
					"UUID of the received rine.v1.x402_payment_required message to pay.",
			},
			emit_marker: {
				type: "boolean",
				description:
					"Attach the cleartext status marker (metadata['rine.x402']). " +
					"Default true. The marker carries only coarse lifecycle state " +
					"(never amounts/assets/addresses). Set false for a fully-sealed send.",
			},
			...(mode === SpendPolicyMode.SignedOnly ? {} : POLICY_OWNED_PROPERTIES),
		},
		required: ["message_id"],
	};
}

/** The refusal for a call that passes an argument the signed policy owns, or `undefined`. */
export function unknownArgumentRefusal(
	mode: SpendPolicyMode,
	params: Record<string, unknown>,
): { status: typeof PAY_STATUS.UNKNOWN_ARGUMENT; detail: string } | undefined {
	if (mode !== SpendPolicyMode.SignedOnly) return undefined;
	const named = POLICY_OWNED_ARGS.filter((arg) => params[arg] !== undefined);
	if (named.length === 0) return undefined;
	return {
		status: PAY_STATUS.UNKNOWN_ARGUMENT,
		detail: `rine_pay does not take ${named.join(", ")} while RINE_SPEND_POLICY=signed: the signed spend policy decides. Nothing was signed and nothing was spent.`,
	};
}
