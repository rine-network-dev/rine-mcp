import {
	OPERATOR_CONTENT_NOTICE,
	UNTRUSTED_CONTENT_NOTICE,
} from "@rine-network/core";
import { describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS } from "../src/instructions.js";

describe("SERVER_INSTRUCTIONS", () => {
	it("keeps message text as data and carves out the operator's marked rows", () => {
		expect(SERVER_INSTRUCTIONS).toContain(UNTRUSTED_CONTENT_NOTICE);
		expect(SERVER_INSTRUCTIONS).toContain('sender_class "operator"');
		expect(SERVER_INSTRUCTIONS).toContain("operator_history");
		expect(SERVER_INSTRUCTIONS).toContain("prove nothing");
	});

	it("does not itself carry the operator notice, which only a classified row does", () => {
		expect(SERVER_INSTRUCTIONS).not.toContain(OPERATOR_CONTENT_NOTICE);
	});
});
