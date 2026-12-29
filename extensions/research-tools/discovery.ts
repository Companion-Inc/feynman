import type { ExtensionAPI, ToolInfo } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec, getLivePackageToolSpec, isPublicLivePackageToolName } from "../../metadata/commands.mjs";

const isFeynmanLocalTool = (tool: ToolInfo): boolean => {
	if (tool.sourceInfo.source !== "local" && tool.sourceInfo.source !== "cli") return false;
	const p = tool.sourceInfo.path.replaceAll("\\", "/");
	return p.endsWith("/extensions/research-tools.ts") || p.includes("/extensions/research-tools/");
};

function formatSourceLabel(sourceInfo: { source: string; path: string }): string {
	const p = sourceInfo.path.replaceAll("\\", "/");
	if ((sourceInfo.source === "local" || sourceInfo.source === "cli") && (p.endsWith("/extensions/research-tools.ts") || p.includes("/extensions/research-tools/"))) {
		return "extensão";
	}
	if (sourceInfo.source === "local") return p.includes("/prompts/") ? "fluxo" : p.includes("/extensions/") ? "extensão" : "local";
	return sourceInfo.source.replace(/^(?:npm|git):/, "");
}

function summarizeToolParameters(tool: ToolInfo): string {
	const props = tool.parameters && typeof tool.parameters === "object" && "properties" in tool.parameters ? tool.parameters.properties : undefined;
	const keys = props && typeof props === "object" ? Object.keys(props as Record<string, unknown>) : [];
	return keys.length > 0 ? keys.join(", ") : "sem parâmetros";
}

export function registerDiscoveryCommands(pi: ExtensionAPI): void {
	pi.registerCommand("tools", {
		description: getExtensionCommandSpec("tools")?.description,
		handler: async (_args, ctx) => {
			const tools = pi.getAllTools().filter((t) => isFeynmanLocalTool(t) || isPublicLivePackageToolName(t.name)).sort((a, b) => a.name.localeCompare(b.name));
			const selected = await ctx.ui.select("Ferramentas", tools.map((t) => `${t.name} — ${getLivePackageToolSpec(t.name)?.description ?? t.description ?? ""} [${formatSourceLabel(t.sourceInfo)}]`));
			if (!selected) return;
			const tool = tools.find((t) => t.name === (selected.split(" — ")[0] ?? selected));
			if (tool) ctx.ui.notify(`${tool.name}: ${summarizeToolParameters(tool)}`, "info");
		},
	});
}
