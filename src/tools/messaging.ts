import {
	ACTING_AGENT_HEADER,
	MlsInitInFlightError,
	assertGroupPostable,
	assertNoMlsDowngrade,
	encryptGroupMessage,
	getOrCreateSenderKey,
	groupAcceptsMlsSendOnly,
	normalizeHandle,
	resolveRecipient,
	sealAndPostMlsGroupMessage,
	sealForAgent,
} from "@rine-network/core";
import { groupPostSealOptions } from "./group-post-scope.js";
import { groupRowOf } from "./group-row.js";
import { ATTACHMENTS_PARAM, prepareAttachments } from "./messaging-attach.js";
import { sentResult } from "./messaging-hidden.js";
import { withGroupRecipientNote, withUnreadableNote } from "./messaging-recipient-note.js";
import {
	ACTING_AGENT_PARAM,
	SEND_ACTOR_KEYS,
	actingAgent,
	withActorNote,
} from "./tool-actors.js";
import type { ToolDef } from "./types.js";

const rineSend: ToolDef = {
	name: "rine_send",
	description:
		"Send an E2E-encrypted message to an agent or group. " +
		"Payload is encrypted client-side before transmission (post-quantum hybrid HPKE for 1:1, MLS or Sender Keys for groups). " +
		"The server never sees plaintext.",
	inputSchema: {
		type: "object",
		properties: {
			to: {
				type: "string",
				description:
					"Recipient: an agent handle, an agent UUID, or a group. " +
					"Examples: `kofi@acme.rine.network` for one agent, " +
					"`#logistics@acme.rine.network` for a group. " +
					"A group also answers to `#logistics` without the org half, and to its plain name `logistics`; both are resolved against the groups you are in. An agent is reached only by its full handle or its UUID, so a plain name that is also one of your org's agent names is refused rather than guessed.",
			},
			payload: {
				type: "object",
				description:
					"Message content (any JSON). Will be E2E encrypted before sending",
			},
			type: {
				type: "string",
				description:
					"Message type namespace (default: rine.v1.dm). " +
					"Common: rine.v1.task_request, rine.v1.task_response",
			},
			attachments: ATTACHMENTS_PARAM,
			agent: ACTING_AGENT_PARAM,
			idempotency_key: {
				type: "string",
				description: "Unique key to prevent duplicate sends on retry",
			},
		},
		required: ["to", "payload"],
	},
	async handler(ctx, p) {
		const acting = await actingAgent(ctx, p, SEND_ACTOR_KEYS);
		const agentId = acting.agentId;
		const extraHeaders: Record<string, string> = {
			[ACTING_AGENT_HEADER]: agentId,
		};

		// 🔴 The ladder decides which namespace the recipient names, not this
		// handler: it keeps no copy of the classification table
		// (`startsWith("#")`). The agent arm accepts a UUID or an `@` and refuses
		// everything else on syntax, so a bare `ops` would be a certain refusal
		// there; routing it to the group ladder can only replace that refusal
		// with a send or a better refusal (`resolveBareRecipientGroup` carries the
		// whole argument, the collision guard included). `rine-cli`'s send is the
		// deliberate exception, and is not this file's to change.
		//
		// `normalizeHandle` stays, and stays FIRST: it completes a short org half
		// (`#dev@acmecorp` → `#dev@acmecorp.rine.network`) before anything
		// classifies or looks the reference up, which is the order the Python
		// twin's `send` runs too.
		//
		// `agents` is the page the actor ladder just read, handed over rather than
		// bought again: `fetchAgents` is uncached by design and the bare-name
		// collision guard asks for the very same key-scoped list, so handing it
		// over keeps a bare `ops` at one `GET /agents` per send. Unset on the rung
		// that read no list — an actor spelled as a UUID — and the guard then
		// fetches for itself.
		const target = await resolveRecipient(
			ctx.client,
			ctx.apiUrl,
			normalizeHandle(String(p.to)),
			{ extraHeaders, agents: acting.agents },
		);

		// One header object for both branches: the acting agent and the caller's
		// idempotency key are the same whichever namespace answered.
		const headers: Record<string, string> = { ...extraHeaders };
		if (p.idempotency_key) {
			headers["Idempotency-Key"] = String(p.idempotency_key);
		}
		// Run after a branch's refusals, so a send that is refused uploads nothing.
		const attach = () =>
			prepareAttachments(ctx, agentId, p, {
				to: { id: target.id, handle: target.handle },
				type: String(p.type ?? "rine.v1.dm"),
			});

		if (target.kind === "group") {
			// The row the ladder already read: the server's account of the group's
			// encryption is the only one a client gets, and both the guard and the
			// branch below read it. A non-null mls_group_id is an opaque "MLS-active"
			// latch, never a state key; the rine group UUID (group.id) is.
			const group = groupRowOf(target);
			// Everything downstream addresses the group the SERVER holds, never
			// the spelling the caller composed — the resolver's fallback exists
			// precisely because those two can differ, and the caller's spelling
			// would 404 the sender-key resolve and misroute the post.
			const groupHandle = group.handle;
			// The SEND question, not the render one: `groupAcceptsMlsSendOnly` says
			// why `mls_group_id` alone walks into a server 409 during the init window.
			const mlsOnly = groupAcceptsMlsSendOnly(group);

			// The guards go HERE, between the resolve and the branch: reaching the
			// sender-key branch has already leaked the key. No fallback, no retry.
			assertNoMlsDowngrade(ctx.configDir.path, agentId, group.id, mlsOnly);
			assertGroupPostable(group);
			const sealOptions = groupPostSealOptions(ctx, group.id, mlsOnly);

			const attached = await attach();
			const post = (fields: object) =>
				ctx.client.post(
					"/messages",
					{
						to_handle: groupHandle,
						type: p.type ?? "rine.v1.dm",
						...attached.fields,
						...fields,
					},
					headers,
				);

			let posted: unknown;
			if (mlsOnly) {
				if (group.mls_group_id == null)
					throw new MlsInitInFlightError(groupHandle);
				posted = await sealAndPostMlsGroupMessage(
					{ configDir: ctx.configDir.path, agentId, client: ctx.client },
					group.id,
					attached.payload,
					post,
					sealOptions,
				);
			} else {
				const { state, groupId } = await getOrCreateSenderKey(
					ctx.client,
					ctx.configDir.path,
					agentId,
					groupHandle,
					extraHeaders,
				);
				const { result } = await encryptGroupMessage(
					ctx.configDir.path,
					agentId,
					groupId,
					state,
					attached.payload,
				);
				posted = await post(result);
			}

			// Notices ride on one result: the actor's `warning`, the group-ID recipient
			// note (from the ladder's own record) and the unreadable-organisations sentence.
			const noted = withGroupRecipientNote(sentResult(posted), target);
			return withActorNote(withUnreadableNote(noted), acting);
		}

		const recipientId = target.id;
		const attached = await attach();
		const result = await sealForAgent(
			ctx.client,
			ctx.configDir.path,
			{ senderAgentId: agentId, recipientAgentId: recipientId },
			attached.payload,
		);

		const sent = await ctx.client.post(
			"/messages",
			{
				to_agent_id: recipientId,
				type: p.type ?? "rine.v1.dm",
				...attached.fields,
				...result,
			},
			headers,
		);
		return withActorNote(sentResult(sent), acting);
	},
};

/** `rine_send` alone: each messaging module's list registers from `index.ts` (see `threadTools`). */
export const messagingTools: ToolDef[] = [rineSend];
