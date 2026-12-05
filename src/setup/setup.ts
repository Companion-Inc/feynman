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
		"Optional packages",
		presets.map((p) => ({ value: p.name, label: p.name, hint: p.description })),
		[],
	);
	if (selected.length === 0) return printInfo("No optional packages selected.");
	for (const name of selected) {
		const preset = presets.find((entry) => entry.name === name);
		if (!preset) continue;
		const exitCode = await installPiPackage({ ...options, feynmanAgentDir: dirname(options.authPath) }, preset.source);
		if (exitCode === 0) printSuccess(`Installed optional preset: ${preset.name}`);
		else printInfo(`Skipped optional preset ${preset.name}: install exited with ${exitCode}.`);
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
			"Non-interactive terminal. Use explicit commands:",
			"  feynman model login <provider>",
			"  feynman model set <provider/model>",
			"  # or configure API keys via env vars/auth.json and rerun `feynman model list`",
			"  feynman alpha login",
			"  feynman doctor",
		]) printInfo(line);
		return;
	}

	try {
		await promptIntro("Feynman setup");
		await runModelSetup(options.settingsPath, options.authPath);
		if (!options.modelOnly) {
			await maybeInstallOptionalPackages(options);
			await maybeConfirmAction(
				isAlphaLoggedIn(),
				"alphaXiv already configured.",
				"Connect alphaXiv now?",
				"Skipping alphaXiv login for now.",
				async () => { await loginAlpha(); return "alphaXiv login complete"; },
				"alphaXiv login skipped",
			);
			await maybeConfirmAction(
				Boolean(resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS)),
				"Preview support already configured.",
				"Install pandoc for preview/export support?",
				"Skipping preview dependency install.",
				async () => setupPreviewDependencies().message,
				"Preview setup skipped",
			);
		}

		await ensureFeynmanSettings(options.settingsPath, options.bundledSettingsPath, options.appRoot, options.defaultThinkingLevel ?? "medium", options.authPath);
		const currentModel = getCurrentModelSpec(options.settingsPath);
		const modelStatus = buildModelStatusSnapshotFromRecords(
			await getSupportedModelRecords(options.authPath),
			await getAvailableModelRecords(options.authPath),
			currentModel,
		);
		printSection("Ready");
		printInfo(`Model: ${currentModel ?? "not set"}`);
		printInfo(`alphaXiv: ${isAlphaLoggedIn() ? "configured" : "not configured"}`);
		printInfo(`Preview: ${resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS) ? "configured" : "not configured"}`);
		printInfo(`Web: ${getPiWebAccessStatus().routeLabel}`);
		if (modelStatus.recommended && !modelStatus.currentValid) printInfo(`Recommended model: ${modelStatus.recommended}`);
		await promptOutro("Feynman is ready");
	} catch (error) {
		if (error instanceof SetupCancelledError) {
			if (!options.modelOnly) {
				printInfo("Setup cancelled.");
				if (!getCurrentModelSpec(options.settingsPath)) printInfo(noModelMessage());
			}
			return;
		}
		throw error;
	}
}
