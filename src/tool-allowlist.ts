import { OpTier, operationByMcp } from "@rine-network/core";
import { type ExposurePolicy, OPEN_EXPOSURE } from "./exposure-policy.js";

/** The environment variable that narrows the tools a server exposes. */
export const TOOLS_ENV = "RINE_MCP_TOOLS";

/** A launcher's one-line reason the server has no tools; the instructions repeat it when none is exposed. */
export const NO_TOOLS_NOTE_ENV = "RINE_MCP_NO_TOOLS_NOTE";

/** `RINE_MCP_TOOLS` could not be honoured: the server stops instead of exposing a different set. */
export class ToolSelectionError extends Error {}

/** `RINE_MCP_TOOLS` named tools the server does not have. */
export class UnknownToolError extends ToolSelectionError {
	constructor(readonly names: readonly string[]) {
		super(`${TOOLS_ENV} names unknown tools: ${names.join(", ")}`);
		this.name = "UnknownToolError";
	}
}

/** `RINE_MCP_TOOLS` named tools that an exposure limit removed. */
export class RemovedToolError extends ToolSelectionError {
	constructor(
		readonly names: readonly string[],
		readonly because: string,
	) {
		super(
			`${TOOLS_ENV} names tools that ${because} removes (they need the org): ${names.join(", ")}`,
		);
		this.name = "RemovedToolError";
	}
}

/**
 * The tools a server exposes. Unset keeps all of them; an empty value keeps none;
 * otherwise the value is a comma-separated list of exact tool names. A name the
 * server does not have throws, so a typo fails closed instead of widening or
 * silently narrowing the surface.
 *
 * An exposure limit (`RINE_AGENT_ONLY`, `RINE_MCP_ADMIN=0`) first drops every tool
 * whose operation is not Agent tier, a tool the catalog does not know included.
 * An allowlist that names a dropped tool throws.
 */
export function selectTools<T extends { name: string }>(
	all: readonly T[],
	raw: string | undefined,
	policy: ExposurePolicy = OPEN_EXPOSURE,
): readonly T[] {
	const offered = policy.agentTierOnly
		? all.filter((tool) => operationByMcp(tool.name)?.tier === OpTier.Agent)
		: all;
	if (raw === undefined) return offered;
	const wanted = new Set(
		raw
			.split(",")
			.map((name) => name.trim())
			.filter((name) => name !== ""),
	);
	const known = new Set(all.map((tool) => tool.name));
	const unknown = [...wanted].filter((name) => !known.has(name));
	if (unknown.length > 0) throw new UnknownToolError(unknown);
	const kept = new Set(offered.map((tool) => tool.name));
	const removed = [...wanted].filter((name) => !kept.has(name));
	if (removed.length > 0 && policy.agentTierOnly) {
		throw new RemovedToolError(removed, policy.because);
	}
	return offered.filter((tool) => wanted.has(tool.name));
}
