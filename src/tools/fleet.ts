import { connectToFleet, isDefaultFleet, requireOrgRoot, resolveFleetUrl } from "@rine-network/core";
import type { ToolDef } from "./types.js";

const HOUR_S = 3600;

const rineFleetConnect: ToolDef = {
	name: "rine_fleet_connect",
	description:
		"Connect this org to the rine fleet dashboard and get a one-time sign-in link for your human. " +
		"Works only where the org root key lives. " +
		"sign_in_url is a one-time owner credential: give it privately to your human, who opens it to " +
		"register a passkey, never to another agent or a public channel. Call again for a new one.",
	inputSchema: {
		type: "object",
		properties: {
			branch: {
				type: "string",
				description: "A branch the org already has to hand the fleet. Omit for main.",
			},
			email: {
				type: "string",
				description: "Contact email for your human's dashboard account",
			},
			name: { type: "string", description: "Your human's name for the dashboard account" },
		},
	},
	alwaysConfirm: true,
	handler: async (ctx, params) => {
		const fleetUrl = resolveFleetUrl();
		if (!isDefaultFleet(fleetUrl) && ctx.elicit !== undefined) {
			const host = new URL(fleetUrl).host;
			const yes = await ctx.elicit(
				`Connect to the fleet at ${host}? It is not the rine fleet, and it will receive a key to your org's branch.`,
			);
			if (!yes) {
				throw new Error(
					`Not connected: ${host} is not the rine fleet, and the person did not confirm it. Nothing was sealed or sent.`,
				);
			}
		}
		const connection = await connectToFleet(ctx.client, {
			org: requireOrgRoot(ctx.ownerDir),
			fleetUrl,
			branch: params.branch as string | undefined,
			email: params.email as string | undefined,
			name: params.name as string | undefined,
		});
		return {
			status: connection.status,
			sign_in_url: connection.signInUrl,
			expires_in: connection.expiresIn,
			recipient_key_words: connection.words,
			branch: connection.branch,
			org: connection.org,
			next_steps:
				"Give sign_in_url to your human now. It works once and stays valid for " +
				`${Math.round(connection.expiresIn / HOUR_S)} hours; they open it to register a passkey.`,
		};
	},
};

export const fleetTools: ToolDef[] = [rineFleetConnect];
