import { listOperations, operationByMcp } from "@rine-network/core";
import { describe, expect, it } from "vitest";
import { tools } from "../src/tools/index.js";

describe("MCP tools against the operation catalog", () => {
	it("maps every tool to exactly one operation", () => {
		const unknown = tools.filter(
			(tool) => operationByMcp(tool.name) === undefined,
		);
		expect(unknown.map((tool) => tool.name)).toEqual([]);
		const operationIds = tools.map((tool) => operationByMcp(tool.name)?.id);
		expect(new Set(operationIds).size).toBe(tools.length);
	});

	it("gives every operation's tool name a tool on the server", () => {
		const names = new Set(tools.map((tool) => tool.name));
		const missing = listOperations()
			.flatMap((op) => (op.mcp === undefined ? [] : [op.mcp]))
			.filter((name) => !names.has(name));
		expect(missing).toEqual([]);
	});

	it("test_covered_by_names_when_read_are_registered_tools", () => {
		const names = new Set(tools.map((tool) => tool.name));
		const covering = listOperations().flatMap((op) =>
			op.mcpGap !== undefined && "coveredBy" in op.mcpGap
				? op.mcpGap.coveredBy
				: [],
		);
		expect(covering.length).toBeGreaterThan(0);
		expect(covering.filter((name) => !names.has(name))).toEqual([]);
	});
});
