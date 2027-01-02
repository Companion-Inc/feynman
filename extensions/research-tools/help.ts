import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import {
	extensionCommandSpecs,
	formatSlashUsage,
	getExtensionCommandSpec,
	getHelpSectionTitle,
	getLivePackageCommandGroups,
	getWorkflowDescription,
	readPromptSpecs,
} from "../../metadata/commands.mjs";
import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { openFeynmanPicker, type PickerItem } from "./picker.js";
import { APP_ROOT } from "./shared.js";

const SECTION_ORDER = ["Research Workflows", "Project & Session", "Setup", "Agents & Delegation", "Live Package Commands"];

function buildHelpSections(pi: ExtensionAPI, lang = resolveActiveLanguage()) {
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
		const localized = "publicDocs" in cmd
			? getExtensionCommandSpec(cmd.name, lang)?.description ?? cmd.description
			: getWorkflowDescription(cmd.name, live.description ?? cmd.description, lang);
		items.push({ usage: formatSlashUsage(cmd), description: localized });
		sections.set(cmd.section, items);
	}
	const ownedNames = new Set(owned.map((e) => e.name));
	const packageGroups = getLivePackageCommandGroups(lang);
	const basePackageGroups = getLivePackageCommandGroups("en");
	for (let i = 0; i < basePackageGroups.length; i += 1) {
		const baseGroup = basePackageGroups[i]!;
		const localizedGroup = packageGroups[i]!;
		const commands = localizedGroup.commands.flatMap((spec) => {
			const live = liveCommands.get(spec.name);
			return live && !ownedNames.has(live.name)
				? [{ usage: spec.usage, description: spec.description ?? live.description ?? "" }]
				: [];
		});
		if (commands.length > 0) sections.set(baseGroup.title, commands);
	}
	return SECTION_ORDER
		.map((title) => ({ title: getHelpSectionTitle(title, lang), commands: sections.get(title) ?? [] }))
		.filter((s) => s.commands.length > 0);
}

export function registerHelpCommand(pi: ExtensionAPI): void {
	pi.registerCommand("help", {
		description: getExtensionCommandSpec("help", "en")?.description ?? "Show grouped Feynman commands and prefill the editor with a selected command.",
		handler: async (_args, ctx) => {
			const lang = resolveActiveLanguage();
			const sections = buildHelpSections(pi, lang);
			const items: PickerItem<string>[] = sections.flatMap((section) =>
				section.commands.map((cmd) => ({
					value: cmd.usage,
					label: cmd.usage,
					description: cmd.description,
					group: section.title,
					detail: cmd.description ? `${cmd.usage} — ${cmd.description}` : cmd.usage,
				})),
			);
			const usage = await openFeynmanPicker(ctx, {
				title: t("Feynman Help", "Ajuda do Feynman", lang),
				subtitle: t("Select a command to insert it into the editor.", "Escolha um comando para inseri-lo no editor.", lang),
				items,
				lang,
			});
			if (!usage) return;
			ctx.ui.setEditorText(usage);
			ctx.ui.notify(t(`Prefilled ${usage}`, `Comando inserido no editor: ${usage}`, lang), "info");
		},
	});
}
