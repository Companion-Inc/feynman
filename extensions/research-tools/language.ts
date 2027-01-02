import { resolve } from "node:path";

import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec } from "../../metadata/commands.mjs";
import {
	getAgentLanguageInstruction,
	LANGUAGE_LABELS,
	normalizeLanguage,
	onLanguageChange,
	resolveActiveLanguage,
	setConfiguredLanguage,
	SUPPORTED_LANGUAGES,
	t,
	type FeynmanLanguage,
} from "../../metadata/i18n.mjs";

const settingsPathForAgent = () => resolve(getAgentDir(), "settings.json");

export function applyLanguageIndicators(ctx: ExtensionContext, lang = resolveActiveLanguage()): void {
	if (!ctx.hasUI || ctx.mode !== "tui") return;
	ctx.ui.setWorkingMessage(t("Working", "Processando", lang));
	ctx.ui.setHiddenThinkingLabel(t("Thinking...", "Pensando...", lang));
}

export function applyAgentLanguageSection(
	sections: Record<string, string> | undefined,
	lang = resolveActiveLanguage(),
): void {
	if (!sections) return;
	const instruction = getAgentLanguageInstruction(lang);
	if (instruction) sections["feynman-language"] = instruction;
	else delete sections["feynman-language"];
}

export function formatLanguageOptionLabel(lang: FeynmanLanguage, current: FeynmanLanguage): string {
	const label = `${LANGUAGE_LABELS[lang]} (${lang})`;
	return lang === current ? `${label} — ${t("current", "atual", current)}` : label;
}

export function registerLanguageCommand(pi: ExtensionAPI): void {
	let activeCtx: ExtensionContext | undefined;

	const unsubscribe = onLanguageChange((lang) => {
		if (activeCtx) applyLanguageIndicators(activeCtx, lang);
	});

	pi.on("session_start", (_event, ctx) => {
		activeCtx = ctx;
		applyLanguageIndicators(ctx);
	});

	pi.on("session_shutdown", () => {
		activeCtx = undefined;
		unsubscribe();
	});

	pi.on("before_agent_start", (event) => {
		applyAgentLanguageSection(event.systemPromptOptions?.sections);
	});

	pi.registerCommand("language", {
		description: getExtensionCommandSpec("language", "en")?.description ?? "Switch interface and response language between English and Brazilian Portuguese.",
		getArgumentCompletions: (prefix: string) => {
			const normalized = prefix.trim().toLowerCase();
			const options = [
				...SUPPORTED_LANGUAGES.map((code) => ({ value: code, label: code, description: LANGUAGE_LABELS[code] })),
				{ value: "status", label: "status", description: t("Show active language", "Mostra o idioma ativo") },
			];
			const matches = options.filter((opt) => opt.value.toLowerCase().startsWith(normalized));
			return matches.length > 0 ? matches : null;
		},
		handler: async (args, ctx) => {
			activeCtx = ctx;
			const settingsPath = settingsPathForAgent();
			const trimmed = args.trim();
			const current = resolveActiveLanguage({ settingsPath });

			if (trimmed.toLowerCase() === "status") {
				ctx.ui.notify(
					t(
						`Current language: ${LANGUAGE_LABELS[current]} (${current}).`,
						`Idioma atual: ${LANGUAGE_LABELS[current]} (${current}).`,
						current,
					),
					"info",
				);
				return;
			}

			let target: FeynmanLanguage | undefined;
			if (!trimmed) {
				if (!ctx.hasUI) {
					ctx.ui.notify(`${LANGUAGE_LABELS[current]} (${current})`, "info");
					return;
				}
				const options = SUPPORTED_LANGUAGES.map((code) => ({
					code,
					label: formatLanguageOptionLabel(code, current),
				}));
				const selected = await ctx.ui.select(
					t("Select interface language", "Escolha o idioma da interface", current),
					options.map((o) => o.label),
				);
				if (!selected) return;
				target = options.find((o) => o.label === selected)?.code;
				if (!target) return;
			} else if (trimmed.toLowerCase() === "unset" || trimmed.toLowerCase() === "clear" || trimmed.toLowerCase() === "default") {
				const effective = setConfiguredLanguage(settingsPath, undefined);
				applyLanguageIndicators(ctx, effective);
				ctx.ui.notify(
					t(
						`Language reset to default: ${LANGUAGE_LABELS[effective]} (${effective}).`,
						`Idioma restaurado para o padrão: ${LANGUAGE_LABELS[effective]} (${effective}).`,
						effective,
					),
					"info",
				);
				return;
			} else {
				target = normalizeLanguage(trimmed);
				if (!target) {
					ctx.ui.notify(
						t(
							`Unsupported language "${trimmed}". Use: en, pt-BR, or default.`,
							`Idioma não suportado "${trimmed}". Use: en, pt-BR ou default.`,
							current,
						),
						"error",
					);
					return;
				}
			}

			const effective = setConfiguredLanguage(settingsPath, target);
			applyLanguageIndicators(ctx, effective);
			if (process.env.FEYNMAN_LANGUAGE) {
				ctx.ui.notify(
					t(
						`Saved ${LANGUAGE_LABELS[target]} (${target}) to settings, but FEYNMAN_LANGUAGE=${process.env.FEYNMAN_LANGUAGE} overrides it for this session.`,
						`${LANGUAGE_LABELS[target]} (${target}) salvo nas configurações, mas FEYNMAN_LANGUAGE=${process.env.FEYNMAN_LANGUAGE} tem prioridade nesta sessão.`,
						effective,
					),
					"warning",
				);
				return;
			}
			ctx.ui.notify(
				t(
					`Language set to ${LANGUAGE_LABELS[effective]} (${effective}). Header and replies update immediately.`,
					`Idioma definido como ${LANGUAGE_LABELS[effective]} (${effective}). O cabeçalho e as respostas já usam o novo idioma.`,
					effective,
				),
				"info",
			);
		},
	});
}
