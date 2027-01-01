import type { ExtensionAPI, ToolInfo } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec, getLivePackageToolDescription, isPublicLivePackageToolName } from "../../metadata/commands.mjs";
import { resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";

const isFeynmanLocalTool = (tool: ToolInfo): boolean => {
	if (tool.sourceInfo.source !== "local" && tool.sourceInfo.source !== "cli") return false;
	const p = tool.sourceInfo.path.replaceAll("\\", "/");
	return p.endsWith("/extensions/research-tools.ts") || p.includes("/extensions/research-tools/");
};

function formatSourceLabel(sourceInfo: { source: string; path: string }, lang: FeynmanLanguage): string {
	const p = sourceInfo.path.replaceAll("\\", "/");
	if ((sourceInfo.source === "local" || sourceInfo.source === "cli") && (p.endsWith("/extensions/research-tools.ts") || p.includes("/extensions/research-tools/"))) {
		return t("extension", "extensão", lang);
	}
	if (sourceInfo.source === "local") return p.includes("/prompts/") ? t("workflow", "fluxo", lang) : p.includes("/extensions/") ? t("extension", "extensão", lang) : "local";
	return sourceInfo.source.replace(/^(?:npm|git):/, "");
}

function summarizeToolParameters(tool: ToolInfo, lang: FeynmanLanguage): string {
	const props = tool.parameters && typeof tool.parameters === "object" && "properties" in tool.parameters ? tool.parameters.properties : undefined;
	const keys = props && typeof props === "object" ? Object.keys(props as Record<string, unknown>) : [];
	return keys.length > 0 ? keys.join(", ") : t("no parameters", "sem parâmetros", lang);
}

export function registerDiscoveryCommands(pi: ExtensionAPI): void {
	pi.registerCommand("tools", {
		description: getExtensionCommandSpec("tools", "en")?.description ?? "Browse public research tools with their source and parameter summary.",
		handler: async (_args, ctx) => {
			const lang = resolveActiveLanguage();
			const tools = pi.getAllTools().filter((tInfo) => isFeynmanLocalTool(tInfo) || isPublicLivePackageToolName(tInfo.name)).sort((a, b) => a.name.localeCompare(b.name));
			const selected = await ctx.ui.select(
				t("Tools", "Ferramentas", lang),
				tools.map((tool) => `${tool.name} — ${getLivePackageToolDescription(tool.name, tool.description ?? "", lang)} [${formatSourceLabel(tool.sourceInfo, lang)}]`),
			);
			if (!selected) return;
			const tool = tools.find((item) => item.name === (selected.split(" — ")[0] ?? selected));
			if (tool) ctx.ui.notify(`${tool.name}: ${summarizeToolParameters(tool, lang)}`, "info");
		},
	});
}
