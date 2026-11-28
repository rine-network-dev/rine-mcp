import { switchFromEnv } from "@rine-network/core";

/** `RINE_MCP_ADMIN=0` removes every tool that is not Agent tier. On by default. */
export const MCP_ADMIN_ENV = "RINE_MCP_ADMIN";

type Env = Readonly<Record<string, string | undefined>>;

/** Whether the admin tools stay registered: they do unless the value says `0` or `false`. */
export function mcpAdminFromEnv(env: Env = process.env): boolean {
	const unset = (env[MCP_ADMIN_ENV] ?? "") === "";
	return unset || switchFromEnv(MCP_ADMIN_ENV, env);
}
