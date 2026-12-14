import { ACTING_AGENT_HEADER, type HttpClient } from "@rine-network/core";

/** Where each verb takes its extra headers: `get(path, params, headers)`, `delete(path, headers, ...)`. */
const HEADER_ARG: Readonly<Record<string, number>> = {
	get: 2,
	post: 2,
	put: 2,
	patch: 2,
	delete: 1,
};

/**
 * The server's client, naming `agentId` as the acting agent on every request.
 *
 * `rine-core`'s file helpers take the client and no headers, so on an org that has several agents
 * they could not say which one uploads or downloads. A request that sets its own header keeps it.
 */
export function actingClient(client: HttpClient, agentId: string): HttpClient {
	const acting = { [ACTING_AGENT_HEADER]: agentId };
	return new Proxy(client, {
		get(target, property) {
			const value: unknown = Reflect.get(target, property, target);
			if (typeof value !== "function") return value;
			const method = value.bind(target) as (...args: unknown[]) => unknown;
			const slot = typeof property === "string" ? HEADER_ARG[property] : undefined;
			if (slot === undefined) return method;
			return (...args: unknown[]) => {
				const held = (args[slot] ?? {}) as Record<string, string>;
				args[slot] = { ...acting, ...held };
				return method(...args);
			};
		},
	});
}
