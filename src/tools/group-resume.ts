import {
	ACTING_AGENT_HEADER,
	type UnfoundedGroupRepair,
	notAnMlsGroupResume,
	resumeOrFoundMlsGroup,
} from "@rine-network/core";
import { explainMlsAdmission } from "./group-admission-explain.js";
import { groupTarget } from "./group-ref.js";
import { actingAgent, withActorNote } from "./tool-actors.js";
import type { ToolContext } from "./types.js";

/**
 * How this surface spells the verb that founds a never-founded MLS group:
 * `rine_group_resume_admission`. Passed to every rine-core renderer that names
 * the remedy for an unfounded group, so the sentence names a verb this surface
 * serves. OpenClaw serves these tool modules, so it passes the same value.
 */
export const TOOL_UNFOUNDED_REPAIR: UnfoundedGroupRepair =
	"tool-group-resume-admission";

/**
 * Found a never-founded MLS group, or seat everyone it has not seated yet.
 *
 * Delegates to `rine-core`'s `resumeOrFoundMlsGroup`, the one copy of the
 * latch branch behind `rine group resume-admission` and the TS SDK's
 * `groups.resumeMlsAdmission()`: an unlatched group is founded, a latched one is
 * continued over its still-unseated members and live invitees. The invitee set
 * comes from `GET /groups/{id}/requests?outstanding=live` (rine-core's
 * `fetchGroupTree`), so an invitee who has not accepted yet is seated, never
 * passed over. Pending Welcomes are installed, scoped to this group, before any
 * local state is required.
 *
 * It never reclaims: `rine_group_reclaim` is this verb plus reclamation, and a
 * resume that quietly removed leaves would change what it bills.
 *
 * An open group runs Sender Keys and has no ratchet tree, so it is refused
 * before any key material is touched, in the CLI's and SDK's own words.
 */
export async function resumeGroupAdmission(
	ctx: ToolContext,
	p: Record<string, unknown>,
): Promise<unknown> {
	const { spelling: ref, id: groupId, row: group } = await groupTarget(ctx, p);
	if (group.enrollment_policy === "open") {
		throw new Error(notAnMlsGroupResume(ref));
	}
	const acting = await actingAgent(ctx, p);
	const actingId = acting.agentId;
	const result = await resumeOrFoundMlsGroup(
		ctx.configDir.path,
		actingId,
		groupId,
		group,
		ctx.client,
		{ [ACTING_AGENT_HEADER]: actingId },
	);
	// The counts and the per-agent outcomes ARE the answer, so they go back as
	// fields, each skip with its sentence, the way `rine_group_invite` reports
	// its admission.
	return withActorNote(explainMlsAdmission(result), acting);
}
