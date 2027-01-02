import type { ExtensionAPI, ToolInfo } from "@earendil-works/pi-coding-agent";

import {
	getExtensionCommandSpec,
	getHelpSectionTitle,
	getLivePackageToolDescription,
	getLivePackageToolGroups,
	isPublicLivePackageToolName,
} from "../../metadata/commands.mjs";
import { resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";
import { openFeynmanPicker, type PickerItem } from "./picker.js";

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

function getToolGroup(toolName: string, lang: FeynmanLanguage): string {
	for (const group of getLivePackageToolGroups("en")) {
		if (group.tools.some((tool) => tool.name === toolName)) {
			return getHelpSectionTitle(group.title, lang);
		}
	}
	return t("Research & Science", "Pesquisa e ciência", lang);
}

export function registerDiscoveryCommands(pi: ExtensionAPI): void {
	pi.registerCommand("tools", {
		description: getExtensionCommandSpec("tools", "en")?.description ?? "Browse public research tools with their source and parameter summary.",
		handler: async (_args, ctx) => {
			const lang = resolveActiveLanguage();
			const tools = pi.getAllTools()
				.filter((tInfo) => isFeynmanLocalTool(tInfo) || isPublicLivePackageToolName(tInfo.name))
				.sort((a, b) => a.name.localeCompare(b.name));
			const groupOrder = [
				t("Research & Science", "Pesquisa e ciência", lang),
				...getLivePackageToolGroups(lang).map((g) => g.title),
			];
			const items: PickerItem<ToolInfo>[] = tools
				.map((tool) => {
					const description = getLivePackageToolDescription(tool.name, tool.description ?? "", lang);
					const source = formatSourceLabel(tool.sourceInfo, lang);
					const params = summarizeToolParameters(tool, lang);
					const group = getToolGroup(tool.name, lang);
					return {
						value: tool,
						label: tool.name,
						description,
						badge: source,
						group,
						keywords: params,
						detail: `${description}\n${t("params", "parâmetros", lang)}: ${params}`,
					};
				})
				.sort((a, b) => {
					const diff = groupOrder.indexOf(a.group ?? "") - groupOrder.indexOf(b.group ?? "");
					return diff !== 0 ? diff : a.label.localeCompare(b.label);
				});

			const tool = await openFeynmanPicker<ToolInfo>(ctx, {
				title: t("Tools", "Ferramentas", lang),
				subtitle: t("Browse active research tools and inspect their parameters.", "Explore as ferramentas ativas e veja seus parâmetros.", lang),
				items,
				lang,
			});
			if (tool) ctx.ui.notify(`${tool.name}: ${summarizeToolParameters(tool, lang)}`, "info");
		},
	});
}
