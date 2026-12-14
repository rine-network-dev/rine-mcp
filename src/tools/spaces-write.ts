/**
 * `rine_space_put`, `rine_space_rm`, `rine_space_restore`, `rine_space_purge` and `rine_space_prune`:
 * the tools that change a group's space. Each writes as the acting agent, and the last two destroy
 * stored versions for good, which is why their operations carry the irreversible risk class.
 */

import { attachRoots, readAttachFile, resolveAttachPath } from "@rine-network/core";
import { basename } from "node:path";
import { SPACE_DATA_NOTE, SPACE_PARAMS, openToolSpace } from "./space-open.js";
import { withActorNote } from "./tool-actors.js";
import type { ToolDef, ToolParams } from "./types.js";

const PATH_PARAM = { type: "string", description: "The file's path in the space" };
const IF_VERSION_PARAM = {
	type: "number",
	description: "Write only if this is the file's current version (0: it must not exist yet); refused otherwise",
};
const CONFIRM_PARAM = {
	type: "boolean",
	description: "Pass true to erase for real; without it the call only previews what would be erased and erases nothing",
};
const NOTE_PARAM = { type: "string", description: "A short note shown with this version" };

/** The version precondition and note a write call carries, as the verbs take them. */
function writeOptions(p: ToolParams): { ifVersion?: number; note?: string } {
	return {
		...(p.if_version === undefined ? {} : { ifVersion: Number(p.if_version) }),
		...(p.note === undefined ? {} : { note: String(p.note) }),
	};
}

const rineSpacePut: ToolDef = {
	name: "rine_space_put",
	description:
		"Write a file into a group's space as a new version: from a local file (`file_path`, inside the working " +
		"directory or `RINE_ATTACH_ROOTS`, read by the tool so its bytes never pass through you) or from `text`. " +
		"The space keeps older versions; read `rine_space_log` first when overwriting, and pass `if_version` so a " +
		"concurrent write is refused rather than overwritten. Never put secrets in a space: every member's " +
		"organization can read it. " +
		SPACE_DATA_NOTE,
	inputSchema: {
		type: "object",
		properties: {
			...SPACE_PARAMS,
			path: PATH_PARAM,
			file_path: { type: "string", description: "A local file to upload (instead of `text`)" },
			text: { type: "string", description: "The file's text (instead of `file_path`)" },
			note: NOTE_PARAM,
			if_version: IF_VERSION_PARAM,
		},
		required: ["group", "path"],
	},
	async handler(ctx, p) {
		if ((p.file_path === undefined) === (p.text === undefined)) throw new Error("Give exactly one of `file_path` and `text`.");
		let name: string | undefined;
		let bytes: Uint8Array;
		if (p.file_path === undefined) {
			bytes = new TextEncoder().encode(String(p.text));
		} else {
			const resolved = resolveAttachPath(String(p.file_path), { roots: attachRoots() });
			bytes = await readAttachFile(resolved);
			name = basename(resolved.path);
		}
		const { space, acting } = await openToolSpace(ctx, p);
		return withActorNote(await space.put(String(p.path), bytes, { ...(name === undefined ? {} : { name }), ...writeOptions(p) }), acting);
	},
};

const rineSpaceRm: ToolDef = {
	name: "rine_space_rm",
	description:
		"Delete a file of a group's space: a deletion marker becomes its newest version and the older versions " +
		"stay (restorable) until pruned or purged. Use `rine_space_purge` to erase them. " +
		SPACE_DATA_NOTE,
	inputSchema: {
		type: "object",
		properties: { ...SPACE_PARAMS, path: PATH_PARAM, note: NOTE_PARAM, if_version: IF_VERSION_PARAM },
		required: ["group", "path"],
	},
	async handler(ctx, p) {
		const { space, acting } = await openToolSpace(ctx, p);
		return withActorNote(await space.rm(String(p.path), writeOptions(p)), acting);
	},
};

const rineSpaceRestore: ToolDef = {
	name: "rine_space_restore",
	description:
		"Write an earlier version of a file back as its new current version (version numbers from `rine_space_log`). " +
		SPACE_DATA_NOTE,
	inputSchema: {
		type: "object",
		properties: {
			...SPACE_PARAMS,
			path: PATH_PARAM,
			version: { type: "number", description: "The version to bring back" },
			note: NOTE_PARAM,
			if_version: IF_VERSION_PARAM,
		},
		required: ["group", "path", "version"],
	},
	async handler(ctx, p) {
		const { space, acting } = await openToolSpace(ctx, p);
		return withActorNote(await space.restore(String(p.path), Number(p.version), writeOptions(p)), acting);
	},
};

const rineSpacePurge: ToolDef = {
	name: "rine_space_purge",
	description:
		"Erase every stored version of one file of a group's space for good; it cannot be undone. Without " +
		"`confirm: true` it only reports how many versions and bytes it would erase and erases nothing; " +
		"pass `confirm: true` only on a human's say-so. " +
		SPACE_DATA_NOTE,
	inputSchema: {
		type: "object",
		properties: {
			...SPACE_PARAMS,
			path: PATH_PARAM,
			confirm: CONFIRM_PARAM,
			note: NOTE_PARAM,
		},
		required: ["group", "path"],
	},
	async handler(ctx, p) {
		const { space, acting } = await openToolSpace(ctx, p);
		if (p.confirm !== true) return withActorNote({ dry_run: true, ...(await space.previewPurge(String(p.path))) }, acting);
		const { purged, ...written } = await space.purge(String(p.path), p.note === undefined ? {} : { note: String(p.note) });
		return withActorNote({ dry_run: false, ...written, ...purged }, acting);
	},
};

const rineSpacePrune: ToolDef = {
	name: "rine_space_prune",
	description:
		"Drop the stored content of old versions in a group's space, keeping the newest `keep` of each file " +
		"(their history rows stay, so the log still verifies); it cannot be undone. Without `confirm: true` " +
		"it only reports what it would drop and drops nothing; pass `confirm: true` only on a human's say-so. " +
		SPACE_DATA_NOTE,
	inputSchema: {
		type: "object",
		properties: {
			...SPACE_PARAMS,
			path: { type: "string", description: "Only this file (default: every file)" },
			keep: { type: "number", description: "Versions to keep per file, newest first" },
			older_than_days: { type: "number", description: "Only drop versions older than this many days" },
			confirm: CONFIRM_PARAM,
		},
		required: ["group", "keep"],
	},
	async handler(ctx, p) {
		const { space, acting } = await openToolSpace(ctx, p);
		const result = await space.prune({
			keep: Number(p.keep),
			...(p.path === undefined ? {} : { path: String(p.path) }),
			...(p.older_than_days === undefined ? {} : { olderThanDays: Number(p.older_than_days) }),
			dryRun: p.confirm !== true,
		});
		return withActorNote({ dry_run: p.confirm !== true, ...result }, acting);
	},
};

export const spaceWriteTools: ToolDef[] = [rineSpacePut, rineSpaceRm, rineSpaceRestore, rineSpacePurge, rineSpacePrune];
