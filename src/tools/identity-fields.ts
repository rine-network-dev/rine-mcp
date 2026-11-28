import {
	DEFAULT_PROFILE,
	PrincipalKind,
	checkIdentityCopy,
	getProfile,
	parsePrincipal,
} from "@rine-network/core";
import type { AgentRead } from "@rine-network/core";
import type { ToolContext } from "./types.js";

/** The principals this process can sign as, read from profile files only: `root.key` is never loaded. */
export interface IdentityTiers {
	agent: string | null;
	admin: string | null;
}

/**
 * The agent tier is the config dir's default agent profile; the admin tier is
 * the owner dir's default profile, else a non-agent profile in the config dir.
 * An agent-only runtime has no admin tier.
 */
export function identityTiers(ctx: ToolContext): IdentityTiers {
	const runtime = getProfile(ctx.configDir.path, DEFAULT_PROFILE);
	const agent =
		runtime !== undefined &&
		parsePrincipal(runtime.principal).kind === PrincipalKind.Agent
			? runtime
			: undefined;
	const admin = ctx.agentOnlyRuntime
		? undefined
		: (getProfile(ctx.ownerDir, DEFAULT_PROFILE) ??
			(runtime !== undefined && runtime !== agent ? runtime : undefined));
	return {
		agent: agent?.principal ?? null,
		admin: admin?.principal ?? null,
	};
}

/** Where this dir was copied from, or undefined when it is not a copy or cannot be told. */
export function copiedFrom(configDir: string): string | undefined {
	try {
		return checkIdentityCopy(configDir)?.copiedFrom;
	} catch {
		return undefined;
	}
}

/** The fields `rine_whoami` adds to the wire answer, with the same keys as `rine --json whoami`. */
export function identityFields(ctx: ToolContext, visible: AgentRead[]) {
	const tiers = identityTiers(ctx);
	const principal =
		tiers.agent === null ? undefined : parsePrincipal(tiers.agent);
	const agentId =
		principal?.kind === PrincipalKind.Agent ? principal.agentId : undefined;
	const own = visible.find((a) => a.id === agentId);
	const copied = copiedFrom(ctx.configDir.path);
	return {
		config_dir: ctx.configDir.path,
		config_dir_shown: ctx.configDir.shown,
		source: ctx.configDir.source,
		tiers,
		...(copied === undefined ? {} : { copied_from: copied }),
		...(ctx.configDir.refused === undefined ||
		ctx.configDir.refused.length === 0
			? {}
			: { refused_project_dirs: ctx.configDir.refused }),
		human_oversight: own?.human_oversight ?? null,
	};
}
