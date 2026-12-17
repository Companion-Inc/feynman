import type { ExtensionAPI, ToolInfo } from "@earendil-works/pi-coding-agent";

import { isPublicLivePackageToolName } from "../../metadata/commands.mjs";

function isFeynmanExtensionSource(sourceInfo: ToolInfo["sourceInfo"]): boolean {
	if (!["local", "cli", "extension"].includes(sourceInfo.source)) return false;
	const path = sourceInfo.path.replaceAll("\\", "/");
	return path.endsWith("/extensions/research-tools.ts")
		|| path.endsWith("/extensions/research-tools-omp.ts")
		|| path.includes("/extensions/research-tools/");
}

function formatSourceLabel(sourceInfo: ToolInfo["sourceInfo"]): string {
	if (isFeynmanExtensionSource(sourceInfo)) return "extension";
	const p = sourceInfo.path.replaceAll("\\", "/");
	if (sourceInfo.source === "local") return p.includes("/prompts/") ? "workflow" : p.includes("/extensions/") ? "extension" : "local";
	return sourceInfo.source.replace(/^(?:npm|git):/, "");
}

function summarizeToolParameters(tool: ToolInfo): string {
	const props = tool.parameters && typeof tool.parameters === "object" && "properties" in tool.parameters ? tool.parameters.properties : undefined;
	const keys = props && typeof props === "object" ? Object.keys(props as Record<string, unknown>) : [];
	return keys.length > 0 ? keys.join(", ") : "no parameters";
}

export function registerDiscoveryCommands(pi: Pick<ExtensionAPI, "getAllTools" | "registerCommand">, name = "tools"): void {
	pi.registerCommand(name, {
		description: "Browse public research tools with their source and parameter summary.",
		handler: async (_args, ctx) => {
			const tools = pi.getAllTools().filter((t) => isFeynmanExtensionSource(t.sourceInfo) || isPublicLivePackageToolName(t.name)).sort((a, b) => a.name.localeCompare(b.name));
			const selected = await ctx.ui.select("Tools", tools.map((t) => `${t.name} — ${t.description ?? ""} [${formatSourceLabel(t.sourceInfo)}]`));
			if (!selected) return;
			const tool = tools.find((t) => t.name === (selected.split(" — ")[0] ?? selected));
			if (tool) ctx.ui.notify(`${tool.name}: ${summarizeToolParameters(tool)}`, "info");
		},
	});
}
