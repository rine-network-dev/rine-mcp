import type { CustodyDirs } from "@rine-network/core";
import type { ToolContext } from "./types.js";

/** The dirs core's custody calls take: the verified runtime dir and the owner dir. */
export function custodyDirsOf(ctx: ToolContext): CustodyDirs {
	return { configDir: ctx.configDir.path, ownerDir: ctx.ownerDir };
}
