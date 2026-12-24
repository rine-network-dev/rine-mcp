import { configDirAt } from "@rine-network/core";
// rine_fulfill tests. The thing under test is the tool's SURFACE wiring: fetch the
// payment, guard (not-payment / no-keys), resolve the facilitator, hand the payment
// to rine-core's SHARED `fulfillPayment` ladder, and map its typed result to the
// tool's wire shape (status, code, receipt, settlement, matched_quote). The ladder
// itself (decrypt, sender guard, ref-bind, refusal receipts, verify/settle) is
// owned by rine-core's payee-fulfill tests, so `fulfillPayment` is stubbed at the
// MCP import boundary here.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockAgentKeysExist = vi.fn();
const mockFulfillPayment = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@rine-network/core")>();
	return {
		...orig,
		agentKeysExist: (...a: unknown[]) => mockAgentKeysExist(...a),
		fulfillPayment: (...a: unknown[]) => mockFulfillPayment(...a),
	};
});

const { X402Error, X402FacilitatorError, X402_ERROR, FULFILL_STATUS } =
	await import("@rine-network/core");
const { fulfillTools } = await import("../../src/tools/x402-fulfill.js");

const rineFulfill = fulfillTools.find((t) => t.name === "rine_fulfill")!;

const PAYER_ID = "11111111-1111-1111-1111-111111111111";
const PAYEE_ID = "22222222-2222-2222-2222-222222222222";
const PAYMENT_ID = "33333333-3333-3333-3333-333333333333";
const QUOTE_ID = "44444444-4444-4444-4444-444444444444";
// EURC on Base Sepolia — in the known-asset registry (6 decimals).
const EURC = "0x808456652fdb597867f38412077a9182bf77359f";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const RECEIPT = { id: "receipt-1", conversation_id: "c-1" };

// The facilitator echoes the v1 network SLUG (never CAIP-2) into the settlement.
const SETTLEMENT = {
	success: true,
	transaction: "0xdeadbeef",
	network: "base-sepolia",
	payer: PAYER_ID,
};

/** A fulfilled ladder result carrying the matched-quote provenance. */
function fulfilled(
	status: string,
	receiptBody: Record<string, unknown> = SETTLEMENT,
	quoteMessageId: string | null = QUOTE_ID,
): Record<string, unknown> {
	return {
		status,
		receipt: RECEIPT,
		outcome: {
			status,
			receiptBody,
			matchedQuote: {
				quoteMessageId,
				amount: "100000",
				asset: EURC,
				network: "eip155:84532",
			},
		},
	};
}

function paymentMessage(
	over: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		id: PAYMENT_ID,
		type: "rine.v1.x402_payment",
		conversation_id: "c-1",
		to_agent_id: PAYEE_ID,
		from_agent_id: PAYER_ID,
		encrypted_payload: "CIPHERTEXT",
		encryption_version: "hpke-hybrid-v2",
		...over,
	};
}

function makeCtx(): ToolContext {
	return {
		client: { get: vi.fn(), post: vi.fn() } as never,
		configDir: configDirAt("/tmp/mcp-fulfill"),
		apiUrl: "https://api.test",
	};
}

/** Wire the ctx so `/messages/{PAYMENT_ID}` returns the payment and the ladder settles it. */
function primeFulfillable(ctx: ToolContext): void {
	(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValue(
		paymentMessage(),
	);
	mockAgentKeysExist.mockReturnValue(true);
	mockFulfillPayment.mockResolvedValue(fulfilled(FULFILL_STATUS.SETTLED));
}

async function fulfill(
	ctx: ToolContext,
	args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
	return (await rineFulfill.handler(ctx, {
		message_id: PAYMENT_ID,
		facilitator: "https://fac.test",
		...args,
	})) as Record<string, unknown>;
}

function ladderParams(): Record<string, unknown> {
	return mockFulfillPayment.mock.calls[0]![0] as Record<string, unknown>;
}

beforeEach(() => {
	mockAgentKeysExist.mockReset();
	mockFulfillPayment.mockReset();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("rine_fulfill — hand-off to the shared ladder", () => {
	it("hands the payment, both agents and the default marker to the ladder", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);

		await fulfill(ctx);

		expect(ladderParams()).toMatchObject({
			client: ctx.client,
			configDir: ctx.configDir.path,
			message: paymentMessage(),
			messageId: PAYMENT_ID,
			payeeAgentId: PAYEE_ID,
			payerAgentId: PAYER_ID,
			emitMarker: true,
			expected: {
				payTo: undefined,
				expectAmount: undefined,
				expectAsset: undefined,
				expectNetwork: undefined,
			},
		});
		expect((ladderParams().facilitator as { url: string }).url).toBe(
			"https://fac.test",
		);
	});

	it("defaults to the keyless payai preset when no facilitator is given", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);

		await fulfill(ctx, { facilitator: undefined });

		expect((ladderParams().facilitator as { url: string }).url).toBe(
			"https://facilitator.payai.network",
		);
	});

	it("forwards the operator expected terms verbatim", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);

		await fulfill(ctx, {
			pay_to: PAY_TO,
			expect_amount: "0.1",
			expect_asset: EURC,
			expect_network: "eip155:84532",
		});

		expect(ladderParams().expected).toEqual({
			payTo: PAY_TO,
			expectAmount: "0.1",
			expectAsset: EURC,
			expectNetwork: "eip155:84532",
		});
	});

	it("forwards emit_marker=false when the caller opts out", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);

		await fulfill(ctx, { emit_marker: false });

		expect(ladderParams().emitMarker).toBe(false);
	});
});

describe("rine_fulfill — result mapping", () => {
	it("maps a settled payment to settlement + receipt + matched_quote", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);

		const result = await fulfill(ctx);

		expect(result).toEqual({
			status: "settled",
			receipt: RECEIPT,
			settlement: {
				success: true,
				transaction: "0xdeadbeef",
				network: "base-sepolia",
				payer: PAYER_ID,
			},
			matched_quote: {
				message_id: QUOTE_ID,
				amount: "100000",
				asset: EURC,
				network: "eip155:84532",
			},
		});
	});

	it("surfaces a null quote id for an operator override", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);
		mockFulfillPayment.mockResolvedValue(
			fulfilled(FULFILL_STATUS.SETTLED, SETTLEMENT, null),
		);

		const result = await fulfill(ctx);

		expect((result.matched_quote as Record<string, unknown>).message_id).toBe(
			null,
		);
	});

	it.each([
		[FULFILL_STATUS.VERIFICATION_FAILED, "signature_mismatch"],
		[FULFILL_STATUS.SETTLEMENT_FAILED, "insufficient_funds"],
	])("maps %s with a null transaction", async (status, reason) => {
		const ctx = makeCtx();
		primeFulfillable(ctx);
		mockFulfillPayment.mockResolvedValue(
			fulfilled(status, {
				success: false,
				transaction: "",
				network: "eip155:84532",
				payer: PAYER_ID,
				errorReason: reason,
			}),
		);

		const result = await fulfill(ctx);

		expect(result.status).toBe(status);
		expect(result.settlement).toMatchObject({
			success: false,
			transaction: null,
		});
		expect(result.receipt).toEqual(RECEIPT);
	});

	it.each([
		[FULFILL_STATUS.PAYMENT_REFUSED, X402_ERROR.NO_QUOTE],
		[FULFILL_STATUS.PAYMENT_REFUSED, X402_ERROR.INAUTHENTIC_SENDER],
		[FULFILL_STATUS.MALFORMED_PAYLOAD, X402_ERROR.MALFORMED_PAYLOAD],
	])("maps the %s refusal (%s) with its code and the threaded receipt", async (status, code) => {
		const ctx = makeCtx();
		primeFulfillable(ctx);
		mockFulfillPayment.mockResolvedValue({
			status,
			error: new X402Error(code, "why"),
			receipt: RECEIPT,
		});

		const result = await fulfill(ctx);

		expect(result).toEqual({ status, code, detail: "why", receipt: RECEIPT });
	});

	it("maps a facilitator outage to facilitator-error with no receipt", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);
		mockFulfillPayment.mockResolvedValue({
			status: FULFILL_STATUS.FACILITATOR_ERROR,
			error: new X402FacilitatorError("verify 400", 400, { error: "x" }),
		});

		const result = await fulfill(ctx);

		expect(result).toEqual({
			status: "facilitator-error",
			facilitator_status: 400,
			detail: "verify 400",
		});
	});

	it("maps an unreadable sender key to sender-unverifiable with no receipt", async () => {
		const ctx = makeCtx();
		primeFulfillable(ctx);
		mockFulfillPayment.mockResolvedValue({
			status: FULFILL_STATUS.SENDER_UNVERIFIABLE,
			error: new X402Error(X402_ERROR.SENDER_UNVERIFIABLE, "key unreadable"),
		});

		const result = await fulfill(ctx);

		expect(result).toEqual({
			status: "sender-unverifiable",
			code: X402_ERROR.SENDER_UNVERIFIABLE,
			detail: "key unreadable",
		});
		expect(result.receipt).toBeUndefined();
	});
});

describe("rine_fulfill — guards before the ladder", () => {
	it("returns no-keys when the payee has no local E2EE keys", async () => {
		const ctx = makeCtx();
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValue(
			paymentMessage(),
		);
		mockAgentKeysExist.mockReturnValue(false);

		const result = await fulfill(ctx);

		expect(result.status).toBe("no-keys");
		expect(mockFulfillPayment).not.toHaveBeenCalled();
	});

	it("returns not-payment for a non-x402_payment message", async () => {
		const ctx = makeCtx();
		(ctx.client.get as ReturnType<typeof vi.fn>).mockResolvedValue(
			paymentMessage({ type: "rine.v1.dm" }),
		);

		const result = await fulfill(ctx);

		expect(result.status).toBe("not-payment");
		expect(mockFulfillPayment).not.toHaveBeenCalled();
	});

	it("requires message_id in its input schema", () => {
		const schema = rineFulfill.inputSchema as { required?: string[] };
		expect(schema.required).toContain("message_id");
	});

	it("exposes the expected-terms override params in its input schema", () => {
		const schema = rineFulfill.inputSchema as {
			properties?: Record<string, unknown>;
		};
		for (const k of [
			"pay_to",
			"expect_amount",
			"expect_asset",
			"expect_network",
		])
			expect(schema.properties).toHaveProperty(k);
	});
});

describe("rine_fulfill — registration", () => {
	it("is registered in the global tools array", async () => {
		const { tools } = await import("../../src/tools/index.js");
		expect(tools.map((t) => t.name)).toContain("rine_fulfill");
	});
});
