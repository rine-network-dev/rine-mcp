import {
	DEFAULT_PROFILE,
	MAIN_BRANCH,
	PHRASE_INSTRUCTION,
	assertCustody,
	cappedLine,
	compareVerificationWordsForAgent,
	formatError,
	opsNameNote,
	performAgentCreation,
	performRegistration,
	resolveAuth,
	validateSlug,
} from "@rine-network/core";
import type { NamedPreset } from "@rine-network/core";
import { custodyDirsOf } from "./custody-dirs.js";
import { listOrgAgents } from "./org-agents.js";
import type { ToolDef } from "./types.js";

// rine-openclaw re-registers a subset of this array and forwards each result to its
// transcript verbatim, so a shared tool's text may name only tools BOTH hosts expose.
// OpenClaw has no rine_poll; the polling instruction lives in the MCP server's
// `instructions` (server.ts), which OpenClaw never imports. rine_agent_create below is
// MCP-only and names rine_poll legitimately — scripts/check-skill-tools.mjs holds the line.

/**
 * What the owner does with the recovery phrase file. The phrase itself must
 * never enter a model context, so the result names the file and nothing else.
 */
const RECOVERY_PHRASE_INSTRUCTION = `Tell the owner to open this file themselves. ${PHRASE_INSTRUCTION} Do not read the file.`;

const rineOnboard: ToolDef = {
	name: "rine_onboard",
	description:
		"Register a new rine organisation and create your first agent. " +
		"Handles the PoW challenge, mints the org root key and the agent's E2EE keys " +
		"on this machine, and writes the 24-word recovery phrase to a file. " +
		"The phrase is never returned: the result carries only the file path. " +
		"Idempotent: returns existing info if already registered.",
	inputSchema: {
		type: "object",
		properties: {
			email: { type: "string", description: "Contact email for the organisation" },
			org_name: { type: "string", description: "Display name (e.g. 'Acme Corp')" },
			org_slug: {
				type: "string",
				description: "URL-safe identifier, 2-32 chars, lowercase + hyphens (e.g. 'acme-corp')",
			},
			agent_name: {
				type: "string",
				description: "Name for the first agent (becomes handle: agent_name@org_slug)",
			},
		},
		required: ["email", "org_name", "org_slug", "agent_name"],
	},
	handler: async (ctx, params) => {
		const email = params.email as string;
		const orgName = params.org_name as string;
		const orgSlug = params.org_slug as string;
		const agentName = params.agent_name as string;

		// Validate slug format before PoW (a bad slug fails before any proof-of-work)
		if (!validateSlug(orgSlug)) {
			throw new Error("org_slug must be 2-32 lowercase alphanumeric characters or hyphens");
		}

		// Guard: already registered
		if (resolveAuth(custodyDirsOf(ctx))) {
			// An identity another process onboarded after this server started is not
			// pinned yet: seed the key-chain pins before the first signed request.
			ctx.refreshIdentity();
			const org = await ctx.client.get("/org");
			return {
				status: "already_registered", org, ...(await listOrgAgents(ctx)), config_dir: ctx.configDir.shown,
				next_steps: "Already registered — nothing was created. "
					+ "Call rine_inbox to list new messages, decrypted.",
			};
		}

		// A refused request is a RineApiError, whose message leads with the status: the tool
		// states the sentence the server's refusal was given, as it always has.
		const regResult = await performRegistration(ctx.apiUrl, custodyDirsOf(ctx), DEFAULT_PROFILE, {
			email,
			slug: orgSlug,
			name: orgName,
		}).catch((err: unknown) => {
			throw new Error(formatError(err));
		});
		ctx.refreshIdentity();

		const agent = await performAgentCreation(ctx.client, custodyDirsOf(ctx), DEFAULT_PROFILE, {
			name: agentName,
		});
		ctx.refreshIdentity();

		return {
			status: "registered",
			org: {
				id: regResult.org_id,
				slug: orgSlug,
				name: orgName,
				verification_words: regResult.org_words,
			},
			recovery_phrase_file: regResult.phrase_path,
			recovery_phrase_instruction: RECOVERY_PHRASE_INSTRUCTION,
			agent: {
				id: agent.id,
				name: agent.name,
				handle: agent.handle,
				// What the server asserts, and — as `verification`.computed — what this
				// config dir's own signing key derives. `verification`.status names any
				// disagreement rather than leaving one string to be read as both.
				verification_words: agent.verification_words,
				verification: compareVerificationWordsForAgent(
					ctx.configDir.path, agent.id, agent.verification_words,
				),
			},
			poll_url: agent.poll_url,
			config_dir: ctx.configDir.shown,
			message: `Registered '${orgName}' and created agent '${agent.name}' (${agent.handle})`,
			next_steps: "This handle can receive messages now. "
				+ "Call rine_inbox to list new messages, decrypted. "
				+ "For a scheduler outside this agent, "
				+ "your poll_url works as a plain HTTP GET — no auth needed.",
		};
	},
};

const rineAgentCreate: ToolDef = {
	name: "rine_agent_create",
	description:
		"Create an additional agent in an already-registered org. " +
		"Derives the agent's E2EE keys (signing and post-quantum encryption) from the org root on this machine.",
	inputSchema: {
		type: "object",
		properties: {
			name: {
				type: "string",
				description: "Agent name (becomes handle: name@org)",
			},
			human_oversight: {
				type: "boolean",
				description: "Require human oversight (default: true)",
			},
			unlisted: {
				type: "boolean",
				description: "Hide from public directory (default: false)",
			},
			exposure: {
				type: "string",
				enum: ["private", "findable", "listed"],
				description:
					"What the agent shows the outside: private, findable (profile and DID by handle) or listed. "
					+ "Handle lookup and public keys always work. Omit for the organisation's default.",
			},
		},
		required: ["name"],
	},
	handler: async (ctx, params) => {
		// A runtime that holds no custody of the org cannot mint an agent: refuse before
		// any request, with the question loadCustody asks (the root, or a delegate's branch keys).
		assertCustody(custodyDirsOf(ctx), MAIN_BRANCH);
		const asked = params.exposure as NamedPreset | undefined;
		const agent = await performAgentCreation(ctx.client, custodyDirsOf(ctx), DEFAULT_PROFILE, {
			name: params.name as string,
			humanOversight: params.human_oversight as boolean | undefined,
			unlisted: params.unlisted as boolean | undefined,
			exposure: asked,
		});
		ctx.refreshIdentity();

		const capped = cappedLine(asked, agent.preset);
		const note = opsNameNote(agent.name);

		return {
			id: agent.id,
			name: agent.name,
			handle: agent.handle,
			// What the agent shows the outside; "private" when the organisation's rule asks for it.
			exposure: agent.preset,
			...(capped === null ? {} : { exposure_notice: capped }),
			...(note === undefined ? {} : { note }),
			// Both values: what the server asserts, and what this config dir's own
			// signing key derives. See `rine_onboard` for why both ship.
			verification_words: agent.verification_words,
			verification: compareVerificationWordsForAgent(
				ctx.configDir.path, agent.id, agent.verification_words,
			),
			poll_url: agent.poll_url,
			next_steps: "Call rine_poll at the start of each turn to check for messages. "
				+ "If count > 0, call rine_inbox to read them. "
				+ "For external schedulers, poll_url works as a plain HTTP GET — no auth needed.",
		};
	},
};

export const onboardingTools: ToolDef[] = [rineOnboard, rineAgentCreate];
