// The `RINE_MCP_TOOLS` allowlist, for a wrapper that execs this server with a
// narrowed tool set and must name the variable and check its own list.
export { NO_TOOLS_NOTE_ENV, TOOLS_ENV, selectTools } from "../tool-allowlist.js";
export type { ToolContext, ToolDef, ToolHandler, ToolParams } from "./types.js";
// Whether a tool call already names its acting agent, for a wrapper that would
// otherwise default one in beside it (`rine-openclaw`'s `channels.rine.agentId`).
// `actorKeysFor` ships with it because the answer depends on the tool: only the
// two sends read `from` as an identity.
export { actorKeysFor, namesActor } from "./tool-actors.js";
// How this surface's tools spell the founding verb, for a wrapper that renders
// rine-core's never-founded note itself (`rine-openclaw`'s set-aside sync).
export { TOOL_UNFOUNDED_REPAIR } from "./group-resume.js";

import { discoveryTools } from "./discovery.js";
import { filesTools } from "./files.js";
import { fleetTools } from "./fleet.js";
import { groupAdminTools } from "./groups-admin.js";
import { groupInspectTools } from "./groups-inspect.js";
import { groupMemberTools } from "./groups-members.js";
import { groupRecoveryTools } from "./groups-recovery.js";
import { groupTools } from "./groups.js";
import { hookTools } from "./hooks.js";
import { identityTools } from "./identity.js";
import { inboxTools } from "./messaging-inbox.js";
import { replyTools } from "./messaging-reply.js";
import { messagingSyncTools } from "./messaging-sync.js";
import { threadTools } from "./messaging-thread.js";
import { messagingTools } from "./messaging.js";
import { onboardingTools } from "./onboarding.js";
import { paymentTools } from "./payments.js";
import { spaceTools } from "./spaces.js";
import { spaceWriteTools } from "./spaces-write.js";
import { withRequiredArgs } from "./require-args.js";
import type { ToolDef } from "./types.js";
import { fulfillTools } from "./x402-fulfill.js";

export const tools: ToolDef[] = [
	...onboardingTools,
	...fleetTools,
	...messagingTools,
	...inboxTools,
	...replyTools,
	...filesTools,
	...spaceTools,
	...spaceWriteTools,
	...threadTools,
	...messagingSyncTools,
	...discoveryTools,
	...groupTools,
	...groupMemberTools,
	...groupInspectTools,
	...groupAdminTools,
	...groupRecoveryTools,
	...identityTools,
	...hookTools,
	...paymentTools,
	...fulfillTools,
].map(withRequiredArgs);
