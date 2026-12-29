import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { extensionCommandSpecs, formatSlashUsage, getExtensionCommandSpec, livePackageCommandGroups, readPromptSpecs } from "../../metadata/commands.mjs";
import { APP_ROOT } from "./shared.js";

const SECTION_TITLES = new Map([["Research Workflows", "Fluxos de pesquisa"], ["Project & Session", "Projeto e sessão"], ["Setup", "Configuração"]]);

function buildHelpSections(pi: ExtensionAPI) {
	const liveCommands = new Map(pi.getCommands().map((c) => [c.name, c]));
	const sections = new Map<string, Array<{ usage: string; description: string }>>();
	const owned = [
		...readPromptSpecs(APP_ROOT).filter((e) => e.section !== "Internal"),
		...extensionCommandSpecs.filter((e) => e.publicDocs),
	];
	for (const cmd of owned) {
		const live = liveCommands.get(cmd.name);
		if (!live) continue;
		const items = sections.get(cmd.section) ?? [];
		items.push({ usage: formatSlashUsage(cmd), description: cmd.description });
		sections.set(cmd.section, items);
	}
	const ownedNames = new Set(owned.map((e) => e.name));
	for (const group of livePackageCommandGroups) {
		const commands = group.commands.flatMap((spec) => {
			const live = liveCommands.get(spec.name);
			return live && !ownedNames.has(live.name) ? [spec] : [];
		});
		if (commands.length > 0) sections.set(group.title, commands);
	}
	const order = [...SECTION_TITLES.keys(), ...livePackageCommandGroups.map((group) => group.title)];
	return order.map((key) => ({ title: SECTION_TITLES.get(key) ?? key, commands: sections.get(key) ?? [] })).filter((s) => s.commands.length > 0);
}

export function registerHelpCommand(pi: ExtensionAPI): void {
	pi.registerCommand("help", {
		description: getExtensionCommandSpec("help")?.description,
		handler: async (_args, ctx) => {
			const items = buildHelpSections(pi).flatMap((s) => [`--- ${s.title} ---`, ...s.commands.map((c) => `${c.usage} — ${c.description}`)]);
			const selected = await ctx.ui.select("Ajuda do Feynman", items);
			if (!selected || selected.startsWith("---")) return;
			const usage = selected.split(" — ")[0]!;
			ctx.ui.setEditorText(usage);
			ctx.ui.notify(`Comando inserido no editor: ${usage}`, "info");
		},
	});
}
