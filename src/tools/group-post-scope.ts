import type { MlsSealOptions } from "@rine-network/core";
import type { ToolContext } from "./types.js";

/**
 * What a host that confines an agent's group posts allows for one group, as
 * answered by {@link ToolContext.groupPostScope}:
 *
 * - `{ members }`: a closed MLS group whose tree may hold no one outside these agent ids;
 * - `"senderKey"`: an open group, sealed with Sender Keys only;
 * - `"any"`: no limit for this group;
 * - `"refuse"`: no post.
 */
export type GroupPostScope = { members: readonly string[] } | "senderKey" | "any" | "refuse";

/** A group post the host's scope does not allow. Nothing was sealed or uploaded. */
export class GroupPostRefusedError extends Error {
	readonly code = "group_post_refused";

	constructor() {
		super("This agent may not post in this group. Nothing was sent.");
		this.name = "GroupPostRefusedError";
	}
}

/**
 * Decide, before anything is sealed or uploaded, how the host lets this group post go.
 * Returns the seal options for the MLS branch (`allowedMembers` for a closed group).
 * Throws {@link GroupPostRefusedError} when the scope refuses the group, when the resolver
 * throws, or when the scope allows only the other kind of seal than the group needs:
 * a decision that cannot be made is a refusal. With no resolver the send is unchanged.
 *
 * `mlsOnly` is the group's own answer from `groupAcceptsMlsSendOnly`: it says which of the two
 * seals this post would use.
 */
export function groupPostSealOptions(
	ctx: ToolContext,
	groupId: string,
	mlsOnly: boolean,
): MlsSealOptions {
	if (!ctx.groupPostScope) return {};
	let scope: GroupPostScope;
	try {
		scope = ctx.groupPostScope(groupId);
	} catch {
		throw new GroupPostRefusedError();
	}
	if (scope === "any") return {};
	if (scope === "senderKey" && !mlsOnly) return {};
	if (typeof scope === "object" && mlsOnly) return { allowedMembers: scope.members };
	throw new GroupPostRefusedError();
}
