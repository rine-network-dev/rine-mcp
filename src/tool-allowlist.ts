/** The environment variable that narrows the tools a server exposes. */
export const TOOLS_ENV = "RINE_MCP_TOOLS";

/** A launcher's one-line reason the server has no tools; the instructions repeat it when none is exposed. */
export const NO_TOOLS_NOTE_ENV = "RINE_MCP_NO_TOOLS_NOTE";

/** `RINE_MCP_TOOLS` named tools the server does not have. */
export class UnknownToolError extends Error {
	constructor(readonly names: readonly string[]) {
		super(`${TOOLS_ENV} names unknown tools: ${names.join(", ")}`);
		this.name = "UnknownToolError";
	}
}

/**
 * The tools a server exposes. Unset keeps all of them; an empty value keeps none;
 * otherwise the value is a comma-separated list of exact tool names. A name the
 * server does not have throws, so a typo fails closed instead of widening or
 * silently narrowing the surface.
 */
export function selectTools<T extends { name: string }>(
	all: readonly T[],
	raw: string | undefined,
): readonly T[] {
	if (raw === undefined) return all;
	const wanted = new Set(
		raw
			.split(",")
			.map((name) => name.trim())
			.filter((name) => name !== ""),
	);
	const known = new Set(all.map((tool) => tool.name));
	const unknown = [...wanted].filter((name) => !known.has(name));
	if (unknown.length > 0) throw new UnknownToolError(unknown);
	return all.filter((tool) => wanted.has(tool.name));
}
