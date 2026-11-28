import type * as Core from "@rine-network/core";

/**
 * `sealedX402Body` over a stand-in `sealForAgent`: core's own call to its
 * sealer cannot be intercepted by a module mock, so the suites that mock the
 * sealer mock this one too, delegating to it. Core's suite covers the real body.
 */
export function sealedBodyOver(seal: (...a: unknown[]) => unknown): typeof Core.sealedX402Body {
	return async (client, configDir, parties, built) => ({
		type: built.type,
		content_type: built.content_type,
		payload_schema: built.payload_schema,
		...((await seal(client, configDir, parties, built.payload)) as object),
		...(built.metadata ? { metadata: built.metadata } : {}),
	});
}
