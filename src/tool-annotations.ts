import { OpTier, Risk, operationByMcp } from "@rine-network/core";
import {
	type ConfirmClass,
	REQUIRES_USER_INTERACTION_META,
	carriesMarker,
} from "./confirm-classes.js";
import type { ToolDef } from "./tools/types.js";

/** The MCP tool annotation hints. They are hints: a client may use them to decide what to ask about. */
export interface ToolAnnotations {
	readOnlyHint?: boolean;
	destructiveHint?: boolean;
	openWorldHint?: boolean;
}

/**
 * The hints an operation's risk carries. An operation above the agent tier is also marked
 * destructive, so hosts that prompt on that hint (Codex `approval_mode`) ask before it runs.
 */
export function annotationsFor(risk: Risk, tier: OpTier = OpTier.Agent): ToolAnnotations {
	const hints = riskHints(risk);
	// MCP reads destructiveHint only beside readOnlyHint false, so an operation above the agent tier is never left read-only.
	return tier === OpTier.Agent
		? hints
		: { ...hints, readOnlyHint: false, destructiveHint: true };
}

function riskHints(risk: Risk): ToolAnnotations {
	switch (risk) {
		case Risk.Read:
			return { readOnlyHint: true };
		case Risk.Outward:
		case Risk.Money:
			return { openWorldHint: true };
		case Risk.Irreversible:
			return { destructiveHint: true };
		case Risk.SelfWrite:
			return { readOnlyHint: false };
	}
}

/** A tool as ListTools reports it. */
export interface ListedTool {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	annotations?: ToolAnnotations;
	_meta?: Record<string, unknown>;
}

/** The ListTools entries: every exposed tool with its risk hints, and the marker on the ones in `confirm`. */
export function listedTools(
	exposed: readonly ToolDef[],
	confirm: ReadonlySet<ConfirmClass>,
): ListedTool[] {
	return exposed.map((tool) => {
		const op = operationByMcp(tool.name);
		return {
			name: tool.name,
			description: tool.description,
			inputSchema: tool.inputSchema,
			...(op !== undefined && { annotations: annotationsFor(op.risk, op.tier) }),
			...((tool.alwaysConfirm === true ||
				carriesMarker(tool.name, confirm)) && {
				_meta: { [REQUIRES_USER_INTERACTION_META]: true },
			}),
		};
	});
}
