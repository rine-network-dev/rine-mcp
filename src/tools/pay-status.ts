/** Terminal outcome statuses of rine_pay (typed — never a bare string). */
export const PAY_STATUS = {
	SUBMITTED: "payment-submitted",
	NO_WALLET: "no-wallet",
	NOT_PAYMENT_REQUIRED: "not-payment-required",
	POLICY_REFUSED: "policy-refused",
	ABOVE_AUTO_PAY_THRESHOLD: "above-auto-pay-threshold",
	ALREADY_PAID: "already-paid",
	WALLET_BUSY: "wallet-busy",
	INAUTHENTIC_QUOTE: "inauthentic-quote",
	SENDER_UNVERIFIABLE: "sender-unverifiable",
	DECLINED: "declined",
	POLICY_UNTRUSTED: "policy-untrusted",
	UNKNOWN_ARGUMENT: "unknown-argument",
} as const;
