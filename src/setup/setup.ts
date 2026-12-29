import { isLoggedIn as isAlphaLoggedIn, login as loginAlpha } from "@companion-ai/alpha-hub/lib";
import { dirname } from "node:path";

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
	const presets = listOptionalPackagePresets();
	if (presets.length === 0) return;
	const selected = await promptMultiSelect(
		"Pacotes opcionais",
		presets.map((p) => ({ value: p.name, label: p.name, hint: p.description })),
		[],
	);
	if (selected.length === 0) return printInfo("Nenhum pacote opcional selecionado.");
	for (const name of selected) {
		const preset = presets.find((entry) => entry.name === name);
		if (!preset) continue;
		const exitCode = await installPiPackage({ ...options, feynmanAgentDir: dirname(options.authPath) }, preset.source);
		if (exitCode === 0) printSuccess(`Pacote opcional instalado: ${preset.name}`);
		else printInfo(`Pacote opcional ${preset.name} ignorado. A instalação terminou com o código ${exitCode}.`);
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
	if (!isInteractiveTerminal()) {
		for (const line of [
			"Terminal não interativo. Use os comandos diretamente:",
			"  feynman model login <provedor>",
			"  feynman model set <provedor/modelo>",
			"  # ou configure as chaves de API nas variáveis de ambiente ou em auth.json e execute novamente `feynman model list`",
			"  feynman alpha login",
			"  feynman doctor",
		]) printInfo(line);
		return;
	}

	try {
		await promptIntro("Configuração do Feynman");
		await runModelSetup(options.settingsPath, options.authPath);
		if (!options.modelOnly) {
			await maybeInstallOptionalPackages(options);
			await maybeConfirmAction(
				isAlphaLoggedIn(),
				"O alphaXiv já está configurado.",
				"Conectar ao alphaXiv agora?",
				"Acesso ao alphaXiv adiado.",
				async () => { await loginAlpha(); return "Login no alphaXiv concluído"; },
				"Login no alphaXiv ignorado",
			);
			await maybeConfirmAction(
				Boolean(resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS)),
				"A pré-visualização já está configurada.",
				"Instalar o Pandoc para pré-visualizar e exportar arquivos?",
				"Instalação da dependência de pré-visualização ignorada.",
				async () => setupPreviewDependencies().message,
				"Configuração da pré-visualização ignorada",
			);
		}

		await ensureFeynmanSettings(options.settingsPath, options.bundledSettingsPath, options.appRoot, options.defaultThinkingLevel ?? "medium", options.authPath);
		const currentModel = getCurrentModelSpec(options.settingsPath);
		const modelStatus = buildModelStatusSnapshotFromRecords(
			await getSupportedModelRecords(options.authPath),
			await getAvailableModelRecords(options.authPath),
			currentModel,
		);
		printSection("Tudo pronto");
		printInfo(`Modelo: ${currentModel ?? "não definido"}`);
		printInfo(`alphaXiv: ${isAlphaLoggedIn() ? "configurado" : "não configurado"}`);
		printInfo(`Pré-visualização: ${resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS) ? "configurada" : "não configurada"}`);
		printInfo(`Web: ${getPiWebAccessStatus().routeLabel}`);
		if (modelStatus.recommended && !modelStatus.currentValid) printInfo(`Modelo recomendado: ${modelStatus.recommended}`);
		await promptOutro("O Feynman está pronto para uso");
	} catch (error) {
		if (error instanceof SetupCancelledError) {
			if (!options.modelOnly) {
				printInfo("Configuração cancelada.");
				if (!getCurrentModelSpec(options.settingsPath)) printInfo(noModelMessage());
			}
			return;
		}
		throw error;
	}
}
