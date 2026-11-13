import type { OperatorPin } from "@rine-network/core";
import type { OperatorSetting } from "./tools/types.js";

/** The environment variables the host sets to name the operator's seat. */
export const OPERATOR_AGENT_ID_ENV = "RINE_OPERATOR_AGENT_ID";
export const OPERATOR_SIGNING_KEY_ENV = "RINE_OPERATOR_SIGNING_KEY";

/**
 * The operator pin from the process environment, or `null` when either value is
 * missing or blank. The environment is configuration the model cannot write, which
 * is why it is the pin's home here. Both must be present: half a pin names nobody,
 * and the classifier compares the id and the full key separately.
 */
export function operatorPinFromEnv(env: NodeJS.ProcessEnv): OperatorPin | null {
	const agentId = env[OPERATOR_AGENT_ID_ENV]?.trim();
	const signingKey = env[OPERATOR_SIGNING_KEY_ENV]?.trim();
	if (!agentId || !signingKey) return null;
	return { agentId, signingKey };
}

/** The operator setting the tools get: the env pin, and warnings on stderr (stdout is the protocol). */
export function operatorSettingFromEnv(env: NodeJS.ProcessEnv): OperatorSetting {
	return {
		pin: operatorPinFromEnv(env),
		warn: (message) => console.error(`rine-mcp: ${message}`),
	};
}
