import { resolve } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncate, visibleWidth } from "@oh-my-pi/pi-tui/text/width";

import { readPromptSpecs } from "../metadata/commands.mjs";
import { registerAlphaTools } from "./research-tools/alpha.js";
import { buildFeynmanBanner, type BannerCache, type BannerContext, type BannerTheme } from "./research-tools/banner.js";
import { buildCurrentDateResearchContext } from "./research-tools/current-date.js";
import { registerDiscoveryCommands } from "./research-tools/discovery.js";
import { registerDocxFallback } from "./research-tools/docx-fallback.js";
import { registerHelpCommand } from "./research-tools/help.js";
import { registerHuggingFaceTools } from "./research-tools/huggingface.js";
import { registerInitCommand, registerOutputsCommand } from "./research-tools/project.js";
import { registerScienceDatabaseTools } from "./research-tools/science-databases.js";
import { APP_ROOT } from "./research-tools/shared.js";

interface BannerSession extends BannerContext {
	hasUI: boolean;
	mode: string;
	ui: {
		setWidget(
			key: string,
			factory: (host: { size(): { rows: number } }, theme: BannerTheme) => { render(width: number): string[] },
			options: { placement: "aboveEditor" },
		): void;
	};
}

// The shared tools use the registration surface OMP supports for Pi extensions.
// The OMP session and prompt events have host-specific payloads.
type OmpExtensionApi = Pick<ExtensionAPI, "getAllTools" | "getCommands" | "registerCommand" | "registerTool">
	& Parameters<typeof registerAlphaTools>[0]
	& Parameters<typeof registerDocxFallback>[0]
	& {
		on(event: "session_start" | "session_switch", handler: (event: unknown, ctx: BannerSession) => Promise<void>): void;
		on(event: "before_agent_start", handler: (event: { systemPrompt: string[] }) => { systemPrompt: string[] }): void;
	};

export default function researchToolsOmp(omp: OmpExtensionApi): void {
	const cache: BannerCache = {};
	const filePrompts = readPromptSpecs(APP_ROOT, "commands");
	const workflows = filePrompts.map(({ name, description }) => ({ name: `/${name}`, description }));
	const commandNames = { help: "feynman-help", tools: "feynman-tools" };

	const installBanner = async (_event: unknown, ctx: BannerSession) => {
		if (!ctx.hasUI || ctx.mode !== "tui") return;
		const render = await buildFeynmanBanner(
			ctx,
			cache,
			workflows,
			omp.getAllTools().length,
			omp.getCommands().length,
			{ visibleWidth, truncateToWidth: truncate },
			resolve(APP_ROOT, "agents"),
		);
		// OMP's setHeader is a no-op in its terminal UI.
		ctx.ui.setWidget("feynman-banner", (host, theme) => ({
			render: (width) => render(theme, width, host.size().rows),
		}), { placement: "aboveEditor" });
	};

	omp.on("session_start", installBanner);
	omp.on("session_switch", installBanner);
	omp.on("before_agent_start", (event) => ({
		systemPrompt: [...event.systemPrompt, buildCurrentDateResearchContext(new Date())],
	}));

	registerAlphaTools(omp);
	registerHuggingFaceTools(omp);
	registerDiscoveryCommands(omp, commandNames.tools);
	registerDocxFallback(omp);
	registerHelpCommand(omp, { commandNames, filePrompts });
	registerInitCommand(omp, { logCommandAvailable: false });
	registerOutputsCommand(omp, { workflowExamples: "/lit or /deepresearch" });
	registerScienceDatabaseTools(omp);
}
