import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { readPromptSpecs } from "../../metadata/commands.mjs";
import { buildFeynmanBanner, type BannerCache } from "./banner.js";
import { APP_ROOT } from "./shared.js";

export function getResearchWorkflows(pi: Pick<ExtensionAPI, "getCommands">, appRoot = APP_ROOT) {
	const names = new Set(readPromptSpecs(appRoot).map((s) => s.name));
	return pi.getCommands().filter((c) => c.source === "prompt" && names.has(c.name)).map((c) => ({ name: `/${c.name}`, description: c.description ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function installFeynmanHeader(pi: ExtensionAPI, ctx: ExtensionContext, cache: BannerCache): Promise<void> {
	if (!ctx.hasUI) return;
	const render = await buildFeynmanBanner(ctx, cache, getResearchWorkflows(pi).filter((wf) => wf.name !== "/log"), pi.getAllTools().length, pi.getCommands().length, { truncateToWidth, visibleWidth });
	ctx.ui.setHeader((_tui, theme) => ({
		render: (width) => render(theme, width),
		invalidate() {},
	}));
}
