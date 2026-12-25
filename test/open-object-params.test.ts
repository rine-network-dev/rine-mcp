import { describe, expect, it } from "vitest";
import { tools } from "../src/tools/index.js";

type Schema = Record<string, unknown>;

/** Paths of nested objects that name no keys and do not say whether other keys are allowed. */
function undeclaredObjects(schema: Schema, path: string): string[] {
	const children: [string, Schema][] = Object.entries(
		(schema.properties ?? {}) as Record<string, Schema>,
	).map(([name, child]) => [`${path}.${name}`, child]);
	if (schema.items) children.push([`${path}[]`, schema.items as Schema]);
	return children.flatMap(([at, child]) => [
		...(child.type === "object" &&
		!child.properties &&
		child.additionalProperties === undefined
			? [at]
			: []),
		...undeclaredObjects(child, at),
	]);
}

describe("object parameters without named keys", () => {
	// OpenClaw closes such an object for OpenAI models, so a send could carry no text.
	it("test_every_tool_when_a_parameter_takes_any_key_says_so", () => {
		expect(
			tools.flatMap((tool) => undeclaredObjects(tool.inputSchema, tool.name)),
		).toEqual([]);
	});
});
