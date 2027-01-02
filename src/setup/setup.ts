import { isLoggedIn as isAlphaLoggedIn, login as loginAlpha } from "@companion-ai/alpha-hub/lib";
import { dirname } from "node:path";

import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { buildModelStatusSnapshotFromRecords, getAvailableModelRecords, getSupportedModelRecords } from "../model/catalog.js";
import { getCurrentModelSpec, runModelSetup } from "../model/commands.js";
import { installPiPackage, listOptionalPackagePresets } from "../pi/packages.js";
import { ensureFeynmanSettings, type ThinkingLevel } from "../pi/settings.js";
import { getPiWebAccessStatus } from "../pi/web-access.js";
import { PANDOC_FALLBACK_PATHS, resolveExecutable } from "../system/executables.js";
import { printInfo, printSection, printSuccess } from "../ui/terminal.js";
import { setupPreviewDependencies } from "./preview.js";
import { isInteractiveTerminal, noModelMessage, promptConfirm, promptIntro, promptMultiSelect, promptOutro, SetupCancelledError } from "./prompts.js";

type SetupOptions = {
	settingsPath: string;
	bundledSettingsPath: string;
	authPath: string;
	workingDir: string;
	sessionDir: string;
	appRoot: string;
	defaultThinkingLevel?: ThinkingLevel;
	modelOnly?: boolean;
};

async function maybeInstallOptionalPackages(options: SetupOptions): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath: options.settingsPath });
	const presets = listOptionalPackagePresets(lang);
	if (presets.length === 0) return;
	const selected = await promptMultiSelect(
		t("Optional packages", "Pacotes opcionais", lang),
		presets.map((p) => ({ value: p.name, label: p.name, hint: p.description })),
		[],
	);
	if (selected.length === 0) return printInfo(t("No optional packages selected.", "Nenhum pacote opcional selecionado.", lang));
	for (const name of selected) {
		const preset = presets.find((entry) => entry.name === name);
		if (!preset) continue;
		const exitCode = await installPiPackage({ ...options, feynmanAgentDir: dirname(options.authPath) }, preset.source);
		if (exitCode === 0) printSuccess(t(`Installed optional preset: ${preset.name}`, `Pacote opcional instalado: ${preset.name}`, lang));
		else printInfo(t(`Skipped optional preset ${preset.name}: install exited with ${exitCode}.`, `Pacote opcional ${preset.name} ignorado (código ${exitCode}).`, lang));
	}
}

async function maybeConfirmAction(alreadyDone: boolean, doneMsg: string, question: string, skipMsg: string, run: () => Promise<string>, failPrefix: string) {
	if (alreadyDone) return printInfo(doneMsg);
	if (!(await promptConfirm(question, false))) return printInfo(skipMsg);
	try {
		printSuccess(await run());
	} catch (error) {
		printInfo(`${failPrefix}: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export async function runSetup(options: SetupOptions): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath: options.settingsPath });
	if (!isInteractiveTerminal()) {
		for (const line of [
			t("Non-interactive terminal. Use explicit commands:", "Terminal não interativo. Use os comandos diretamente:", lang),
			t("  feynman model login <provider>", "  feynman model login <provedor>", lang),
			t("  feynman model set <provider/model>", "  feynman model set <provedor/modelo>", lang),
			t(
				"  # or configure API keys via env vars/auth.json and rerun `feynman model list`",
				"  # ou configure as chaves de API nas variáveis de ambiente ou em auth.json e execute `feynman model list`",
				lang,
			),
			"  feynman alpha login",
			"  feynman doctor",
		]) printInfo(line);
		return;
	}

	try {
		await promptIntro(t("Feynman setup", "Configuração do Feynman", lang));
		await runModelSetup(options.settingsPath, options.authPath);
		if (!options.modelOnly) {
			await maybeInstallOptionalPackages(options);
			await maybeConfirmAction(
				isAlphaLoggedIn(),
				t("alphaXiv already configured.", "O alphaXiv já está configurado.", lang),
				t("Connect alphaXiv now?", "Conectar ao alphaXiv agora?", lang),
				t("Skipping alphaXiv login for now.", "Login no alphaXiv adiado.", lang),
				async () => { await loginAlpha(); return t("alphaXiv login complete", "Login no alphaXiv concluído", lang); },
				t("alphaXiv login skipped", "Login no alphaXiv ignorado", lang),
			);
			await maybeConfirmAction(
				Boolean(resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS)),
				t("Preview support already configured.", "A pré-visualização já está configurada.", lang),
				t("Install pandoc for preview/export support?", "Instalar o Pandoc para pré-visualizar e exportar arquivos?", lang),
				t("Skipping preview dependency install.", "Instalação da dependência de pré-visualização ignorada.", lang),
				async () => setupPreviewDependencies().message,
				t("Preview setup skipped", "Configuração da pré-visualização ignorada", lang),
			);
		}

		await ensureFeynmanSettings(options.settingsPath, options.bundledSettingsPath, options.appRoot, options.defaultThinkingLevel ?? "medium", options.authPath);
		const currentModel = getCurrentModelSpec(options.settingsPath);
		const modelStatus = buildModelStatusSnapshotFromRecords(
			await getSupportedModelRecords(options.authPath),
			await getAvailableModelRecords(options.authPath),
			currentModel,
		);
		printSection(t("Ready", "Tudo pronto", lang));
		printInfo(`${t("Model", "Modelo", lang)}: ${currentModel ?? t("not set", "não definido", lang)}`);
		printInfo(`alphaXiv: ${isAlphaLoggedIn() ? t("configured", "configurado", lang) : t("not configured", "não configurado", lang)}`);
		printInfo(`${t("Preview", "Pré-visualização", lang)}: ${resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS) ? t("configured", "configurada", lang) : t("not configured", "não configurada", lang)}`);
		printInfo(`Web: ${getPiWebAccessStatus(undefined, undefined, lang).routeLabel}`);
		if (modelStatus.recommended && !modelStatus.currentValid) {
			printInfo(`${t("Recommended model", "Modelo recomendado", lang)}: ${modelStatus.recommended}`);
		}
		await promptOutro(t("Feynman is ready", "O Feynman está pronto para uso", lang));
	} catch (error) {
		if (error instanceof SetupCancelledError) {
			if (!options.modelOnly) {
				printInfo(t("Setup cancelled.", "Configuração cancelada.", lang));
				if (!getCurrentModelSpec(options.settingsPath)) printInfo(noModelMessage());
			}
			return;
		}
		throw error;
	}
}
