import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { extensionCommandSpecs, formatSlashUsage, getExtensionCommandSpec, livePackageCommandGroups, readPromptSpecs } from "../../metadata/commands.mjs";
import { APP_ROOT } from "./shared.js";

const SECTION_ORDER = ["Research Workflows", "Project & Session", "Setup", "Agents & Delegation", "Live Package Commands"];

type HelpOptions = {
	commandNames?: Record<string, string>;
	filePrompts?: ReturnType<typeof readPromptSpecs>;
};

function buildHelpSections(pi: Pick<ExtensionAPI, "getCommands">, { commandNames, filePrompts }: HelpOptions) {
	const liveCommands = new Map<string, { description?: string }>(pi.getCommands().map((c) => [c.name, c]));
	// OMP serves plugin file commands through its slash-command catalog, outside getCommands().
	for (const prompt of filePrompts ?? []) liveCommands.set(prompt.name, prompt);
	const sections = new Map<string, Array<{ usage: string; description: string }>>();
	const owned = [
		...(filePrompts ?? readPromptSpecs(APP_ROOT)).filter((e) => e.section !== "Internal"),
		...extensionCommandSpecs.filter((e) => e.publicDocs).map((e) => ({ ...e, name: commandNames?.[e.name] ?? e.name })),
	];
	for (const cmd of owned) {
		const live = liveCommands.get(cmd.name);
		if (!live) continue;
		const items = sections.get(cmd.section) ?? [];
		items.push({ usage: formatSlashUsage(cmd), description: live.description ?? cmd.description });
		sections.set(cmd.section, items);
	}
	const ownedNames = new Set(owned.map((e) => e.name));
	for (const group of livePackageCommandGroups) {
		const commands = group.commands.flatMap((spec) => {
			const live = liveCommands.get(spec.name);
			return live && !ownedNames.has(spec.name) ? [{ usage: spec.usage, description: live.description ?? "" }] : [];
		});
		if (commands.length > 0) sections.set(group.title, commands);
	}
	return SECTION_ORDER.map((title) => ({ title, commands: sections.get(title) ?? [] })).filter((s) => s.commands.length > 0);
}

export function registerHelpCommand(pi: Pick<ExtensionAPI, "getCommands" | "registerCommand">, options: HelpOptions = {}): void {
	pi.registerCommand(options.commandNames?.help ?? "help", {
		description: getExtensionCommandSpec("help")?.description ?? "Show grouped Feynman commands and prefill the editor with a selected command.",
		handler: async (_args, ctx) => {
			const items = buildHelpSections(pi, options).flatMap((s) => [`--- ${s.title} ---`, ...s.commands.map((c) => `${c.usage} — ${c.description}`)]);
			const selected = await ctx.ui.select("Feynman Help", items);
			if (!selected || selected.startsWith("---")) return;
			const usage = selected.split(" — ")[0]!;
			ctx.ui.setEditorText(usage);
			ctx.ui.notify(`Prefilled ${usage}`, "info");
		},
	});
}
