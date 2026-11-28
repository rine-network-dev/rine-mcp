import { copiedFrom } from "./tools/identity-fields.js";
import type { ToolContext } from "./tools/types.js";

/** The stderr lines the server prints at startup: which identity dir it acts from, and a warning for a copy. */
export function identityBanner(ctx: ToolContext): string[] {
	const shown = ctx.configDir.shown;
	const lines = [`rine-mcp: identity ${shown} (${ctx.configDir.source})`];
	const copied = copiedFrom(ctx.configDir.path);
	if (copied !== undefined) {
		lines.push(
			`rine-mcp: warning: ${shown} is a copy of ${ctx.configDir.show(copied)}; its keys are shared with the original. Create a fresh identity for this copy instead of running both.`,
		);
	}
	return lines;
}
