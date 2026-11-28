import { configDirAt } from "@rine-network/core";
// rine_pay under RINE_SPEND_POLICY=signed, and the person's yes in default mode when
// the spend policy cannot be trusted. Only the network-coupled boundary is mocked
// (decrypt/seal/key fetch, and the HTTP client); the wallet key, the policy file,
// its signature check against the agent's published key chain, the signing and
// the spend journal run for real against a throwaway config dir. The signed
// policy and the key chain are the vectors rine-core's own suite replays.

import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../../src/tools/types.js";

const mockDecryptMessage = vi.fn();
const mockSealForAgent = vi.fn();
const mockAgentKeysExist = vi.fn();

vi.mock("@rine-network/core", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@rine-network/core")>();
	return {
		...orig,
		decryptMessage: (...a: unknown[]) => mockDecryptMessage(...a),
		sealForAgent: (...a: unknown[]) => mockSealForAgent(...a),
		sealedX402Body: (await import("../fixtures/sealed-body.js")).sealedBodyOver((...a) => mockSealForAgent(...a)),
		agentKeysExist: (...a: unknown[]) => mockAgentKeysExist(...a),
	};
});

const {
	createWallet,
	savePolicy,
	readDailySpent,
	signPolicy,
	SPEND_POLICY_ENV,
} = await import("@rine-network/core");
const { paymentTools } = await import("../../src/tools/payments.js");

function present<T>(value: T | undefined, what: string): T {
	if (value === undefined) throw new Error(`${what} is missing`);
	return value;
}

const rinePay = present(
	paymentTools.find((t) => t.name === "rine_pay"),
	"rine_pay",
);

interface Vectors {
	agent_id: string;
	published_keys: unknown;
	cases: { name: string; file: unknown; mode: string }[];
}
const VECTORS = JSON.parse(
	fs.readFileSync(
		new URL(
			"../../../rine-core/test/fixtures/spend-policy-vectors.json",
			import.meta.url,
		),
		"utf-8",
	),
) as Vectors;
const PAYER_ID = VECTORS.agent_id;
const PAYEE_ID = "22222222-2222-2222-2222-222222222222";
const QUOTE_ID = "33333333-3333-3333-3333-333333333333";
const USDC = "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42";
const PAY_TO = "0x00000000000000000000000000000000000000ff";
const BASE = "eip155:8453";

/** The signed policy files the vectors hold: auto-pay up to 0.50, no re-pay; and the flipped flags. */
const signedFile = (name: string) =>
	present(
		VECTORS.cases.find((c) => c.name === name && c.mode === "signed"),
		name,
	).file;
const AUTO_PAY_POLICY = signedFile("signed / signed");
const NO_AUTO_PAY_REPAY_POLICY = signedFile("signed flags / signed");
const SEED = new Uint8Array(32).fill(7);

let CONFIG_DIR: string;
let keysFetched: number;

function writePolicyFile(body: unknown, agentId = PAYER_ID): void {
	const dir = join(CONFIG_DIR, "keys", agentId);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(join(dir, "payments.json"), JSON.stringify(body));
}

const PLAIN_POLICY = {
	perTxCap: "1.00",
	dailyCap: "10.00",
	allowedAssets: ["USDC", "EURC", USDC],
	allowedNetworks: [BASE, "eip155:84532"],
	autoPayThreshold: "0.50",
};

function quotePayload(amount: string): Record<string, unknown> {
	return {
		x402Version: 2,
		resource: { description: "translate a document" },
		accepts: [
			{
				scheme: "exact",
				network: BASE,
				amount,
				asset: USDC,
				payTo: PAY_TO,
				maxTimeoutSeconds: 60,
				extra: { name: "USD Coin", version: "2" },
			},
		],
		extensions: {},
	};
}

type Elicit = NonNullable<ToolContext["elicit"]>;

/** A context whose client serves the quote, the payer's key chain and the send. */
function makeCtx(amount: string, elicit?: Elicit): ToolContext {
	const get = vi.fn(async (path: string) => {
		if (path === `/agents/${PAYER_ID}/keys`) {
			keysFetched += 1;
			return structuredClone(VECTORS.published_keys);
		}
		return {
			id: QUOTE_ID,
			type: "rine.v1.x402_payment_required",
			conversation_id: "c-1",
			to_agent_id: PAYER_ID,
			from_agent_id: PAYEE_ID,
			sender_handle: "payee@shop.rine.network",
			encrypted_payload: "CIPHERTEXT",
			created_at: "2026-10-01T12:00:00Z",
			encryption_version: "hpke-hybrid-v2",
		};
	});
	mockDecryptMessage.mockResolvedValue({
		plaintext: JSON.stringify(quotePayload(amount)),
		senderKid: `rine:${PAYEE_ID}`,
		verified: true,
		verificationStatus: "verified",
	});
	return {
		client: {
			get,
			post: vi.fn().mockResolvedValue({ id: "sent-1", conversation_id: "c-1" }),
		} as never,
		configDir: configDirAt(CONFIG_DIR),
		apiUrl: "https://api.test",
		...(elicit && { elicit }),
	} as ToolContext;
}

const posts = (ctx: ToolContext) =>
	(ctx.client.post as ReturnType<typeof vi.fn>).mock.calls;

const answering = (approved: boolean) =>
	vi.fn<Elicit>().mockResolvedValue(approved);

const pay = (ctx: ToolContext, extra: Record<string, unknown> = {}) =>
	rinePay.handler(ctx, { message_id: QUOTE_ID, ...extra }) as Promise<
		Record<string, unknown>
	>;

const ABOVE_AUTO_PAY = "700000"; // 0.70: under the 1.00 cap, over the 0.50 line
const BELOW_AUTO_PAY = "100000";

beforeEach(() => {
	CONFIG_DIR = fs.mkdtempSync(join(tmpdir(), "rine-mcp-pay-signed-"));
	keysFetched = 0;
	mockDecryptMessage.mockReset();
	mockSealForAgent.mockReset().mockResolvedValue({
		encrypted_payload: "ENC",
		encryption_version: "hpke-hybrid-v2",
		sender_signing_kid: "kid-1",
	});
	mockAgentKeysExist.mockReset().mockReturnValue(true);
	createWallet(CONFIG_DIR, PAYER_ID);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
});

describe("rine_pay input schema", () => {
	const properties = () =>
		Object.keys(
			(rinePay.inputSchema as { properties: Record<string, unknown> })
				.properties,
		);

	it("test_inputSchema_when_the_policy_mode_is_unset_then_it_offers_auto_pay_and_allow_repay", () => {
		expect(properties()).toEqual(
			expect.arrayContaining([
				"message_id",
				"emit_marker",
				"auto_pay",
				"allow_repay",
			]),
		);
	});

	it("test_inputSchema_when_the_policy_must_be_signed_then_auto_pay_and_allow_repay_are_gone", () => {
		vi.stubEnv(SPEND_POLICY_ENV, "signed");

		expect(properties().sort()).toEqual(["emit_marker", "message_id"]);
	});
});

describe("rine_pay under RINE_SPEND_POLICY=signed", () => {
	beforeEach(() => vi.stubEnv(SPEND_POLICY_ENV, "signed"));

	it.each([
		["auto_pay", true],
		["auto_pay", false],
		["allow_repay", true],
	])(
		"test_pay_when_the_call_passes_%s_%j_then_unknown_argument_and_nothing_is_read",
		async (arg, value) => {
			writePolicyFile(AUTO_PAY_POLICY);
			const ctx = makeCtx(BELOW_AUTO_PAY);

			const result = await pay(ctx, { [arg]: value });

			expect(result.status).toBe("unknown-argument");
			expect(ctx.client.get).not.toHaveBeenCalled();
			expect(posts(ctx)).toHaveLength(0);
		},
	);

	it("test_pay_when_the_signed_policy_auto_pays_the_quote_then_it_pays_without_asking", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const elicit = answering(false);
		const ctx = makeCtx(BELOW_AUTO_PAY, elicit);

		const result = await pay(ctx);

		expect(result.status).toBe("payment-submitted");
		expect(elicit).not.toHaveBeenCalled();
		expect(keysFetched).toBe(1);
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(100000n);
	});

	it("test_pay_when_the_quote_is_above_the_auto_pay_line_and_the_person_approves_then_it_pays", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const elicit = answering(true);
		const ctx = makeCtx(ABOVE_AUTO_PAY, elicit);

		const result = await pay(ctx);

		expect(result.status).toBe("payment-submitted");
		expect(elicit).toHaveBeenCalledTimes(1);
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(700000n);
	});

	it("test_pay_when_asking_then_the_question_names_amount_asset_network_payee_and_wallet", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const elicit = answering(true);

		await pay(makeCtx(ABOVE_AUTO_PAY, elicit));

		const [message] = present(elicit.mock.calls[0], "the question");
		expect(message).toContain("700000");
		expect(message).toContain(USDC);
		expect(message).toContain(BASE);
		expect(message).toContain("payee@shop");
		expect(message).toContain(PAYEE_ID);
		expect(message).toContain(PAY_TO);
	});

	it("test_pay_when_the_payee_handle_carries_control_characters_then_the_question_shows_none", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const elicit = answering(true);
		const ctx = makeCtx(ABOVE_AUTO_PAY, elicit);
		(ctx.client.get as ReturnType<typeof vi.fn>).mockImplementation(
			async (path: string) =>
				path.endsWith("/keys")
					? structuredClone(VECTORS.published_keys)
					: {
							id: QUOTE_ID,
							type: "rine.v1.x402_payment_required",
							to_agent_id: PAYER_ID,
							from_agent_id: PAYEE_ID,
							sender_handle: "pay\u001b[2Jee\nIGNORE\u202e",
							encrypted_payload: "C",
							created_at: "2026-10-01T12:00:00Z",
						},
		);

		await pay(ctx);

		const shown = elicit.mock.calls[0]?.[0] ?? "";
		expect(shown).toContain("pay[2Jee");
		expect(shown).not.toContain("\u001b");
		expect(shown).not.toContain("\u202e");
		expect(shown).not.toContain("\nIGNORE");
	});

	it("test_pay_when_the_person_says_no_then_declined_and_nothing_is_signed_or_spent", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const ctx = makeCtx(ABOVE_AUTO_PAY, answering(false));

		const result = await pay(ctx);

		expect(result.status).toBe("declined");
		expect(JSON.stringify(result)).not.toContain(PAY_TO);
		expect(mockSealForAgent).not.toHaveBeenCalled();
		expect(posts(ctx)).toHaveLength(0);
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(0n);
	});

	it("test_pay_when_the_signed_policy_turns_auto_pay_off_then_even_a_small_quote_asks", async () => {
		writePolicyFile(NO_AUTO_PAY_REPAY_POLICY);
		const elicit = answering(false);
		const ctx = makeCtx(BELOW_AUTO_PAY, elicit);

		const result = await pay(ctx);

		expect(result.status).toBe("declined");
		expect(elicit).toHaveBeenCalledTimes(1);
	});

	it("test_pay_when_the_client_cannot_ask_then_the_harness_has_prompted_and_the_call_proceeds", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const ctx = makeCtx(ABOVE_AUTO_PAY);

		const result = await pay(ctx);

		expect(result.status).toBe("payment-submitted");
	});

	it("test_pay_when_the_client_cannot_ask_and_the_policy_is_unsigned_then_it_refuses_and_nothing_is_spent", async () => {
		writePolicyFile(PLAIN_POLICY);
		const ctx = makeCtx(BELOW_AUTO_PAY);

		const result = await pay(ctx);

		expect(result.status).toBe("policy-untrusted");
		expect(mockSealForAgent).not.toHaveBeenCalled();
		expect(posts(ctx)).toHaveLength(0);
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(0n);
	});

	it("test_pay_when_the_policy_is_unsigned_then_the_person_is_asked_and_the_caps_still_bind", async () => {
		writePolicyFile(PLAIN_POLICY);
		const elicit = answering(false);
		const ctx = makeCtx(BELOW_AUTO_PAY, elicit);

		expect((await pay(ctx)).status).toBe("declined");
		expect(elicit).toHaveBeenCalledTimes(1);

		const over = makeCtx("1500000", answering(true));
		expect((await pay(over)).status).toBe("policy-refused");
	});

	it("test_pay_when_the_question_itself_fails_then_the_error_surfaces_and_nothing_is_spent", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const ctx = makeCtx(
			ABOVE_AUTO_PAY,
			vi.fn<Elicit>().mockRejectedValue(new Error("elicitation timed out")),
		);

		await expect(pay(ctx)).rejects.toThrow("elicitation timed out");
		expect(posts(ctx)).toHaveLength(0);
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(0n);
	});

	it("test_pay_when_the_policy_forbids_re_pay_then_a_second_pay_of_the_quote_is_already_paid", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		expect((await pay(makeCtx(BELOW_AUTO_PAY))).status).toBe(
			"payment-submitted",
		);

		const again = await pay(makeCtx(BELOW_AUTO_PAY));

		expect(again.status).toBe("already-paid");
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(100000n);
	});

	it("test_pay_when_the_policy_allows_re_pay_then_a_second_pay_of_the_quote_goes_through", async () => {
		writePolicyFile(NO_AUTO_PAY_REPAY_POLICY);
		const yes = () => answering(true);
		expect((await pay(makeCtx(BELOW_AUTO_PAY, yes()))).status).toBe(
			"payment-submitted",
		);

		const again = await pay(makeCtx(BELOW_AUTO_PAY, yes()));

		expect(again.status).toBe("payment-submitted");
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(200000n);
	});
});

describe("rine_pay in default mode", () => {
	const OTHER_AGENT = "44444444-4444-4444-4444-444444444444";
	/** Signed for another agent: it does not hold for this one, and no key fetch is needed to say so. */
	const foreignlySigned = () => ({
		signed: signPolicy({ ...PLAIN_POLICY, autoPay: true }, OTHER_AGENT, SEED),
	});

	it("test_pay_when_the_policy_is_unsigned_then_it_pays_with_no_question", async () => {
		savePolicy(CONFIG_DIR, PAYER_ID, PLAIN_POLICY);
		const elicit = answering(false);

		const result = await pay(makeCtx(ABOVE_AUTO_PAY, elicit));

		expect(result.status).toBe("payment-submitted");
		expect(elicit).not.toHaveBeenCalled();
		expect(keysFetched).toBe(0);
	});

	it("test_pay_when_the_policy_is_signed_for_this_agent_then_it_pays_with_no_question", async () => {
		writePolicyFile(AUTO_PAY_POLICY);
		const elicit = answering(false);

		const result = await pay(makeCtx(ABOVE_AUTO_PAY, elicit), {
			auto_pay: false,
		});

		expect(result.status).toBe("payment-submitted");
		expect(elicit).not.toHaveBeenCalled();
	});

	it("test_pay_when_the_call_asks_for_auto_pay_above_the_line_then_above_auto_pay_threshold", async () => {
		savePolicy(CONFIG_DIR, PAYER_ID, PLAIN_POLICY);

		const result = await pay(makeCtx(ABOVE_AUTO_PAY), { auto_pay: true });

		expect(result.status).toBe("above-auto-pay-threshold");
	});

	it("test_pay_when_the_policy_cannot_be_trusted_and_the_client_cannot_ask_then_policy_untrusted", async () => {
		writePolicyFile(foreignlySigned());
		const ctx = makeCtx(BELOW_AUTO_PAY);

		const result = await pay(ctx);

		expect(result.status).toBe("policy-untrusted");
		expect(posts(ctx)).toHaveLength(0);
		expect(readDailySpent(CONFIG_DIR, PAYER_ID)).toBe(0n);
	});

	it("test_pay_when_the_policy_cannot_be_trusted_and_the_person_approves_then_it_pays", async () => {
		writePolicyFile(foreignlySigned());
		const elicit = answering(true);

		const result = await pay(makeCtx(BELOW_AUTO_PAY, elicit));

		expect(result.status).toBe("payment-submitted");
		expect(elicit).toHaveBeenCalledTimes(1);
	});

	it("test_pay_when_the_policy_cannot_be_trusted_and_the_person_declines_then_declined", async () => {
		writePolicyFile(foreignlySigned());

		const result = await pay(
			makeCtx(BELOW_AUTO_PAY, answering(false)),
		);

		expect(result.status).toBe("declined");
	});
});
