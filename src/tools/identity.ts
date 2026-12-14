import type { AgentKeyMatch, WhoAmIRead } from "@rine-network/core";
import {
	DEFAULT_PROFILE,
	agentKeyMatches,
	agentKeysExist,
	getWalletAddress,
	getProfile,
	loadPolicy,
	verifyIdentitySpiffe,
	walletKeyExists,
} from "@rine-network/core";
import { identityFields } from "./identity-fields.js";
import type { ToolDef } from "./types.js";

const rineWhoami: ToolDef = {
	name: "rine_whoami",
	// The `id`→`handle` clause is the pointer this tool owes. It returns raw wire
	// and renders no prose, so `rine_groups` hands back `member_agent_ids` as
	// UUIDs — values a model has never seen for itself and cannot join to
	// anything without being told where the other half of the pair lives. This
	// tool IS that other half: it is the only place the two are reported side by
	// side. Adding the pointer here costs one clause; resolving the ids inside
	// `rine_groups` would mean this surface stopped emitting the wire.
	description:
		"Show current rine identity: org name/slug, trust tier, and all agents " +
		"with their handles, policies, local key status, key_match (match, " +
		"mismatch, local_only, server_only or none: mismatch means the server " +
		"publishes keys this machine does not hold, so peers' messages to that " +
		"agent cannot be read here), and x402 wallet info " +
		"(EVM address + whether a spend policy is set — never key material). " +
		"Each agent's id is reported next to its handle, which is what rine_groups' " +
		"member_agent_ids needs: those are agent UUIDs, and this is where you " +
		"resolve one to the agent it names — including your own. " +
		"Also reports which config dir this process acts from (config_dir, " +
		"config_dir_shown, source), the principals it can sign as (tiers), " +
		"refused_project_dirs when a project folder was skipped, and, for a " +
		"copied dir, copied_from.",
	inputSchema: { type: "object", properties: {} },
	async handler(ctx) {
		// `/whoami` answers every principal kind, scoped to what this one may see.
		const { org, agents: visible } = (await ctx.client.get(
			"/whoami",
		)) as WhoAmIRead;

		// One chunked batch read for every agent's published keys, not one
		// `GET /agents/{id}/keys` per agent.
		// A failed read (unreadable local key file, 5xx, timeout) drops `key_match`
		// for every agent instead of failing the tool: whoami is the diagnostic
		// an agent with broken keys needs, and `has_keys` still reports.
		const keyMatch = await agentKeyMatches(
			ctx.configDir.path,
			visible.map((a) => a.id),
			ctx.client,
		).catch(() => new Map<string, AgentKeyMatch>());
		const agents = visible.map((a) => ({
			...a,
			has_keys: agentKeysExist(ctx.configDir.path, a.id),
			key_match: keyMatch.get(a.id),
			// x402 wallet: public address only (deriving it needs no secret to
			// leave the process), plus a boolean policy-present flag. The wallet
			// private key and the policy contents are NEVER surfaced.
			wallet_address: walletKeyExists(ctx.configDir.path, a.id)
				? getWalletAddress(ctx.configDir.path, a.id)
				: null,
			has_payment_policy: loadPolicy(ctx.configDir.path, a.id) !== null,
		}));

		return { org, agents, ...identityFields(ctx, visible) };
	},
};

const rinePoll: ToolDef = {
	name: "rine_poll",
	description:
		"Lightweight inbox count — returns pending message count without downloading them. " +
		"Uses the poll token from onboarding (no auth overhead). " +
		"Call at the start of each turn. If count > 0, call rine_inbox to read messages. " +
		"If this errors, call rine_onboard first. " +
		"It counts messages no client of this agent has taken yet. A client that streams for this agent " +
		"(the rine Claude Code plugin, `rine stream`) takes each message as it arrives, so next to one " +
		"this count stays 0: list recent mail with rine_inbox and status `all` instead.",
	inputSchema: {
		type: "object",
		properties: {},
	},
	async handler(ctx) {
		const pollUrl = getProfile(ctx.configDir.path, DEFAULT_PROFILE)?.poll_url;

		if (!pollUrl) {
			throw new Error(
				"No poll token found. Register with rine_onboard or generate one with 'rine poll-token'.",
			);
		}

		const res = await fetch(pollUrl, { signal: AbortSignal.timeout(30_000) });
		if (!res.ok) {
			throw new Error(`Poll failed: ${res.status} ${res.statusText}`);
		}
		const body = (await res.json()) as Record<string, unknown>;
		if (typeof body.count !== "number") {
			throw new Error(`Unexpected poll response: ${JSON.stringify(body)}`);
		}
		return { count: body.count };
	},
};

const rineVerifyIdentity: ToolDef = {
	name: "rine_verify_identity",
	description:
		"Prove control of a SPIFFE identity for an agent, elevating the org to trust tier 2. " +
		"Supply a SPIFFE JWT-SVID (compact JWS) via `svid` — its `aud` is bound to a single-use " +
		"challenge minted by the server, so the flow is replay-safe. Automatic fetch from " +
		"SPIFFE_ENDPOINT_SOCKET is not available in this build; pass `svid` explicitly.",
	inputSchema: {
		type: "object",
		properties: {
			agent_id: { type: "string", description: "Agent UUID to verify." },
			svid: {
				type: "string",
				description:
					"A SPIFFE JWT-SVID (compact JWS) whose aud matches the issued challenge.",
			},
		},
		required: ["agent_id"],
	},
	async handler(ctx, params) {
		return verifyIdentitySpiffe(ctx.client, params.agent_id as string, {
			svid: params.svid as string | undefined,
		});
	},
};

export const identityTools: ToolDef[] = [
	rineWhoami,
	rinePoll,
	rineVerifyIdentity,
];
