import {
	type AuthDirs,
	HttpClient,
	type ResolvedAuth,
	type TokenFn,
	type WhoAmIRead,
	createTierTokenFn,
	inBackground,
	jitteredRefreshMargin,
	oversightFromEnv,
	pinOwnIdentity,
	resolveApiUrl,
	resolveConfigDir,
	resolveOwnerDir,
	startupEscrowSweep,
} from "@rine-network/core";
import { OversightState } from "./confirm-classes.js";
import {
	type ExposurePolicy,
	exposurePolicyFromEnv,
} from "./exposure-policy.js";
import { operatorSettingFromEnv } from "./operator-env.js";
import { NO_AGENT_REFUSAL } from "./tool-error.js";
import type { ToolContext } from "./tools/types.js";

export interface ServerContext {
	ctx: ToolContext;
	/**
	 * Clear the escrow files a previous process left behind, once per server
	 * process, for the one agent this principal can act as (every local agent
	 * for an org principal). Never throws; the library's own gate keeps a second
	 * call inside the heartbeat interval from repeating the pass.
	 */
	sweepEscrowAtStart(): void;
	/**
	 * What `/whoami` says about the acting agent's `human_oversight`, for `RINE_ENFORCE_OVERSIGHT`.
	 * Reads nothing while that is off. The answer is kept until {@link ToolContext.refreshIdentity}
	 * runs, and a read that fails is {@link OversightState.Unreadable}, with one line on stderr.
	 */
	oversight(): Promise<OversightState>;
}

/**
 * Build the HTTP client and tool context for this process.
 *
 * The principal is resolved from the owner and config dirs, never from a
 * credentials file, and re-resolved when {@link ToolContext.refreshIdentity}
 * runs. The client's key-chain pins are seeded with the caller's own org and
 * agent ids, the way the SDK's client does, so a peer-key response that places
 * one of our agents under another org is refused instead of trusted on first use.
 *
 * The CLI's `createClient` (`rine-cli/src/action.ts`) wires the same core calls
 * for one command. The two stay separate on purpose: this one lives as long as
 * the server, so it resolves the principal lazily and re-resolves it on demand.
 */
export function createServerContext(
	policy: ExposurePolicy = exposurePolicyFromEnv(),
): ServerContext {
	const configDir = resolveConfigDir();
	const ownerDir = resolveOwnerDir(configDir);
	// A runtime limited to Agent-tier tools (`RINE_AGENT_ONLY`, `RINE_MCP_ADMIN=0`) signs
	// from the config dir alone and never reads the owner dir, so no call can sign as
	// `org:` or `branch:`, a sibling `agent` argument included.
	const dirs: AuthDirs = policy.agentTierOnly
		? { configDir: configDir.path, agentOnly: true }
		: { configDir: configDir.path, ownerDir };
	const apiUrl = resolveApiUrl();
	const envToken = process.env.RINE_TOKEN;
	// Drawn once for this long-lived process so co-located agents desynchronize their
	// refreshes instead of clustering into the same minute.
	const refreshMargin = jitteredRefreshMargin();

	// Only a FOUND identity is kept (inside the tier auth): a server started before
	// this dir held an agent looks again on the next mint, so an onboarding in
	// another process comes live without a restart.
	const tier = createTierTokenFn(dirs, apiUrl, undefined, { refreshMargin });
	const currentAuth = (): ResolvedAuth | undefined =>
		tier.agentAuth() ?? tier.adminAuth();

	const tokenFn: TokenFn = async (force, scope) => {
		if (!envToken && !currentAuth()) {
			throw new Error(
				dirs.agentOnly === true
					? NO_AGENT_REFUSAL
					: "Not registered — call rine_onboard first",
			);
		}
		return tier.tokenFn(force, scope);
	};
	const client = new HttpClient({
		tokenFn,
		apiUrl,
		canRefresh: tier.canRefresh,
		localAgent: tier.localAgent,
	});

	let oversight: OversightState | undefined;
	const enforceOversight = oversightFromEnv();
	const readOversight = async (): Promise<OversightState> => {
		if (!enforceOversight) return OversightState.NotRequired;
		if (oversight !== undefined) return oversight;
		try {
			const { agents } = (await client.get("/whoami")) as WhoAmIRead;
			const agentId = tier.agentAuth()?.agentId;
			const own =
				agentId === undefined
					? agents.length === 1
						? agents[0]
						: undefined
					: agents.find((a) => a.id === agentId);
			if (own === undefined) throw new Error("no single acting agent");
			oversight = own.human_oversight
				? OversightState.Required
				: OversightState.NotRequired;
			return oversight;
		} catch (err) {
			const reason = err instanceof Error ? err.message : String(err);
			console.error(
				`rine-mcp: could not read human_oversight (${reason}); treating the agent as under oversight`,
			);
			return OversightState.Unreadable;
		}
	};

	const refreshIdentity = (): void => {
		oversight = undefined;
		tier.reset();
		pinOwnIdentity(client, dirs.configDir, currentAuth);
	};
	refreshIdentity();

	return {
		ctx: {
			client,
			configDir,
			ownerDir,
			agentOnlyRuntime: dirs.agentOnly === true,
			apiUrl,
			refreshIdentity,
			operator: operatorSettingFromEnv(process.env),
		},
		oversight: readOversight,
		sweepEscrowAtStart() {
			inBackground(() =>
				startupEscrowSweep(client, dirs.configDir, tier.agentAuth()?.agentId),
			);
		},
	};
}
