import {
	ConsentEnvError,
	OpTier,
	Risk,
	SpendPolicyMode,
	operationByMcp,
	oversightFromEnv,
	spendPolicyModeFromEnv,
} from "@rine-network/core";

/** `RINE_MCP_CONFIRM`: a comma list of the tool classes that carry the forced-prompt marker. Unset by default. */
export const MCP_CONFIRM_ENV = "RINE_MCP_CONFIRM";

/** The `_meta` key a harness reads as "ask the user before this tool runs". */
export const REQUIRES_USER_INTERACTION_META =
	"anthropic/requiresUserInteraction";

export const ConfirmClass = {
	/** Tools whose operation is not Agent tier. */
	Admin: "admin",
	Irreversible: "irreversible",
	Outward: "outward",
	Money: "money",
	/** Every tool. */
	All: "all",
} as const;
export type ConfirmClass = (typeof ConfirmClass)[keyof typeof ConfirmClass];

/** What `/whoami` said about the acting agent's `human_oversight`. */
export const OversightState = {
	Required: "required",
	NotRequired: "not-required",
	/** The read failed, or named no agent: treated as required, so a failure never loosens the lock. */
	Unreadable: "unreadable",
} as const;
export type OversightState =
	(typeof OversightState)[keyof typeof OversightState];

/** What the acting agent and the connected client contribute to the marker set. */
export interface ConfirmIdentity {
	oversight: OversightState;
	/** The client can be asked a question (`ToolContext.elicit` is set). Unset means it cannot. */
	elicitation?: boolean;
}

type Env = Readonly<Record<string, string | undefined>>;

const CLASSES: readonly ConfirmClass[] = Object.values(ConfirmClass);

const isConfirmClass = (name: string): name is ConfirmClass =>
	(CLASSES as readonly string[]).includes(name);

const RISK_OF: Readonly<Partial<Record<ConfirmClass, Risk>>> = {
	[ConfirmClass.Irreversible]: Risk.Irreversible,
	[ConfirmClass.Outward]: Risk.Outward,
	[ConfirmClass.Money]: Risk.Money,
};

/** The classes `RINE_MCP_CONFIRM` names. An unknown token throws, so a typo never leaves a prompt off. */
export function parseConfirmClasses(env: Env = process.env): Set<ConfirmClass> {
	const classes = new Set<ConfirmClass>();
	for (const token of (env[MCP_CONFIRM_ENV] ?? "").split(",")) {
		const name = token.trim();
		if (name === "") continue;
		if (!isConfirmClass(name)) {
			throw new ConsentEnvError(MCP_CONFIRM_ENV, name, CLASSES);
		}
		classes.add(name);
	}
	return classes;
}

/** Parses every opt-in switch that shapes the marker set, so a typo stops the server before it serves. */
export function validateConsentEnv(env: Env = process.env): void {
	confirmClassesFor(env, { oversight: OversightState.NotRequired });
}

/**
 * The one place that decides which classes carry the marker: `RINE_MCP_CONFIRM`, plus
 * `outward` and `irreversible` when `RINE_ENFORCE_OVERSIGHT` is on and the acting agent
 * is under human oversight (or that could not be read), plus `money` when
 * `RINE_SPEND_POLICY=signed` and the client cannot be asked: `rine_pay` then has no one to
 * ask itself, so the harness asks before it runs.
 */
export function confirmClassesFor(
	env: Env,
	identity: ConfirmIdentity,
): ReadonlySet<ConfirmClass> {
	const classes = parseConfirmClasses(env);
	if (
		oversightFromEnv(env) &&
		identity.oversight !== OversightState.NotRequired
	) {
		classes.add(ConfirmClass.Outward);
		classes.add(ConfirmClass.Irreversible);
	}
	if (
		spendPolicyModeFromEnv(env) === SpendPolicyMode.SignedOnly &&
		identity.elicitation !== true
	) {
		classes.add(ConfirmClass.Money);
	}
	return classes;
}

/** Whether `tool` falls in one of `classes`. A tool the catalog does not know counts as Admin: it fails closed. */
export function carriesMarker(
	tool: string,
	classes: ReadonlySet<ConfirmClass>,
): boolean {
	if (classes.size === 0) return false;
	if (classes.has(ConfirmClass.All)) return true;
	const op = operationByMcp(tool);
	if (
		classes.has(ConfirmClass.Admin) &&
		(op === undefined || op.tier !== OpTier.Agent)
	) {
		return true;
	}
	return (
		op !== undefined && [...classes].some((cls) => RISK_OF[cls] === op.risk)
	);
}
