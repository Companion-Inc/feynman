import { getUserName as getAlphaUserName, isLoggedIn as isAlphaLoggedIn } from "@companion-ai/alpha-hub/lib";
import { getValidToken as getValidAlphaToken } from "@companion-ai/alpha-hub/lib/auth";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { verifyAlphaAuthStatus } from "../alpha-auth-status.js";
import { buildModelStatusSnapshotFromRecords, getAvailableModelRecords, getSupportedModelRecords } from "../model/catalog.js";
import { readCurrentModelSpec } from "../model/commands.js";
import { createModelRuntime, getModelsJsonPath } from "../model/registry.js";
import { getConfiguredServiceTier } from "../model/service-tier.js";
import { findWindowsBash, validatePiInstallation, WINDOWS_BASH_MISSING_NOTICE } from "../pi/runtime.js";
import { openGlobalSettings } from "../pi/settings.js";
import { formatPiWebAccessDoctorLines, getPiWebAccessStatus } from "../pi/web-access.js";
import { PANDOC_FALLBACK_PATHS, resolveBrowser, resolveExecutable } from "../system/executables.js";
import { isTelemetryDisabled } from "../telemetry/posthog.js";
import { printInfo, printPanel, printSection } from "../ui/terminal.js";

export type DoctorOptions = { settingsPath: string; authPath: string; sessionDir: string; workingDir: string; appRoot: string };
export type FeynmanStatusSnapshot = {
	model?: string;
	modelValid: boolean;
	recommendedModel?: string;
	recommendedModelReason?: string;
	availableModels: string[];
	authenticatedModelCount: number;
	authenticatedProviderCount: number;
	modelGuidance: string[];
	alphaLoggedIn: boolean;
	alphaUser?: string;
	webRouteLabel: string;
	previewConfigured: boolean;
	sessionDir: string;
	pandocReady: boolean;
	browserReady: boolean;
	piReady: boolean;
	missingPiBits: string[];
};

async function findProvidersMissingApiKey(modelRuntime: ModelRuntime, authPath: string): Promise<string[]> {
	const builtIn = await ModelRuntime.create({ authPath, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
	return modelRuntime
		.getProviders()
		.filter((p) => !builtIn.getProvider(p.id) && modelRuntime.getModels(p.id).length > 0 && !modelRuntime.getProviderAuthStatus(p.id).configured)
		.map((p) => p.id);
}

export async function collectStatusSnapshot(options: DoctorOptions): Promise<FeynmanStatusSnapshot> {
	const pandocPath = resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS);
	const browserPath = process.env.PUPPETEER_EXECUTABLE_PATH ?? resolveBrowser();
	const missingPiBits = validatePiInstallation(options.appRoot);
	const modelStatus = buildModelStatusSnapshotFromRecords(
		await getSupportedModelRecords(options.authPath),
		await getAvailableModelRecords(options.authPath),
		await readCurrentModelSpec(options.settingsPath),
	);
	const alphaLoggedIn = isAlphaLoggedIn();
	return {
		model: modelStatus.current,
		modelValid: modelStatus.currentValid,
		recommendedModel: modelStatus.recommended,
		recommendedModelReason: modelStatus.recommendationReason,
		availableModels: modelStatus.availableModels,
		authenticatedModelCount: modelStatus.availableModels.length,
		authenticatedProviderCount: modelStatus.providers.filter((p) => p.configured).length,
		modelGuidance: modelStatus.guidance,
		alphaLoggedIn,
		alphaUser: alphaLoggedIn ? getAlphaUserName() ?? undefined : undefined,
		webRouteLabel: getPiWebAccessStatus().routeLabel,
		previewConfigured: Boolean(pandocPath),
		sessionDir: options.sessionDir,
		pandocReady: Boolean(pandocPath),
		browserReady: Boolean(browserPath),
		piReady: missingPiBits.length === 0,
		missingPiBits,
	};
}

export async function runStatus(options: DoctorOptions): Promise<void> {
	const s = await collectStatusSnapshot(options);
	printPanel("Feynman Status", ["Current setup summary for the research shell."]);
	printSection("Core");
	for (const line of [
		`Model: ${s.model ?? "not configured"}`,
		`Model valid: ${s.modelValid ? "yes" : "no"}`,
		`Authenticated models: ${s.authenticatedModelCount}`,
		`Authenticated providers: ${s.authenticatedProviderCount}`,
		`Recommended model: ${s.recommendedModel ?? "not available"}`,
		`alphaXiv: ${s.alphaLoggedIn ? s.alphaUser ?? "configured" : "not configured"}`,
		`Web access: pi-web-access (${s.webRouteLabel})`,
		`Service tier: ${getConfiguredServiceTier(options.settingsPath) ?? "not set"}`,
		`Preview: ${s.previewConfigured ? "configured" : "not configured"}`,
		`Telemetry: ${isTelemetryDisabled() ? "off" : "on (anonymous usage metadata; set FEYNMAN_TELEMETRY=off to disable)"}`,
	]) printInfo(line);
	printSection("Paths");
	printInfo(`Sessions: ${s.sessionDir}`);
	printSection("Runtime");
	printInfo(`Pi runtime: ${s.piReady ? "ready" : "missing files"}`);
	printInfo(`Pandoc: ${s.pandocReady ? "ready" : "missing"}`);
	printInfo(`Browser preview: ${s.browserReady ? "ready" : "missing"}`);
	for (const entry of s.missingPiBits) printInfo(`  missing: ${entry}`);
	if (s.modelGuidance.length > 0) {
		printSection("Next Steps");
		for (const line of s.modelGuidance) printInfo(line);
	}
}

export async function runDoctor(options: DoctorOptions): Promise<void> {
	const { settings } = await openGlobalSettings(options.settingsPath, { cwd: options.workingDir });
	const modelRuntime = await createModelRuntime(options.authPath);
	const supportedModels = await getSupportedModelRecords(options.authPath);
	const modelStatus = await collectStatusSnapshot(options);
	const pandocPath = resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS);
	const browserPath = process.env.PUPPETEER_EXECUTABLE_PATH ?? resolveBrowser();

	printPanel("Feynman Doctor", ["Checks config, auth, runtime wiring, and preview dependencies."]);
	console.log(`working dir: ${options.workingDir}\nsession dir: ${options.sessionDir}\n`);

	const alphaStatus = await verifyAlphaAuthStatus({ getValidToken: getValidAlphaToken }).catch((error: unknown) => ({
		authenticated: false as const,
		error: error instanceof Error ? error.message : String(error),
	}));
	if (alphaStatus.authenticated) {
		console.log("alphaXiv auth: ok");
		const name = ("name" in alphaStatus ? alphaStatus.name : undefined) ?? getAlphaUserName();
		if (name) console.log(`  user: ${name}`);
	} else if ("error" in alphaStatus) {
		console.log(`alphaXiv auth: unverified (${alphaStatus.error})`);
	} else {
		console.log(`alphaXiv auth: ${isAlphaLoggedIn() ? "expired, run feynman alpha login" : "missing"}`);
	}

	console.log(`supported models: ${supportedModels.length}`);
	if (modelStatus.availableModels.length > 0) console.log(`  authenticated sample: ${modelStatus.availableModels.slice(0, 6).join(", ")}`);
	const defaultProvider = settings.getDefaultProvider();
	const defaultModel = settings.getDefaultModel();
	console.log(`default model: ${defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "not set"}`);
	console.log(`default model valid: ${modelStatus.modelValid ? "yes" : "no"}`);
	console.log(`authenticated providers: ${modelStatus.authenticatedProviderCount}`);
	console.log(`authenticated models: ${modelStatus.authenticatedModelCount}`);
	console.log(`service tier: ${getConfiguredServiceTier(options.settingsPath) ?? "not set"}`);
	console.log(`recommended model: ${modelStatus.recommendedModel ?? "not available"}`);
	if (modelStatus.recommendedModelReason) console.log(`  why: ${modelStatus.recommendedModelReason}`);

	const modelsError = modelRuntime.getError();
	if (modelsError) {
		console.log("models.json: error");
		for (const line of modelsError.split("\n")) console.log(`  ${line}`);
	} else {
		console.log(`models.json: ${getModelsJsonPath(options.authPath)}`);
		const missingApiKeyProviders = await findProvidersMissingApiKey(modelRuntime, options.authPath);
		if (missingApiKeyProviders.length > 0) {
			console.log(`  warning: provider(s) missing apiKey: ${missingApiKeyProviders.join(", ")}`);
			console.log("  note: custom providers with a models[] list need an apiKey in models.json or a stored key to be available.");
		}
	}

	console.log(`pandoc: ${pandocPath ?? "missing"}`);
	if (process.platform === "win32") {
		const shellPath = settings.getShellPath();
		console.log(`bash: ${shellPath ? `${shellPath} (shellPath)` : findWindowsBash()?.path ?? `missing. ${WINDOWS_BASH_MISSING_NOTICE}`}`);
	}
	console.log(`browser preview runtime: ${browserPath ?? "missing"}`);
	for (const line of formatPiWebAccessDoctorLines()) console.log(line);
	const quietStartup = settings.getQuietStartup();
	console.log(`quiet startup: ${quietStartup === "header" ? "header only" : quietStartup === true ? "enabled" : "disabled"}`);
	console.log(`theme: ${settings.getThemeSetting() ?? "not set"}`);
	if (modelStatus.missingPiBits.length > 0) {
		console.log("pi runtime: missing files");
		for (const entry of modelStatus.missingPiBits) console.log(`  ${entry}`);
	} else {
		console.log("pi runtime: ok");
	}
	for (const line of modelStatus.modelGuidance) console.log(`next step: ${line}`);
	console.log("setup hint: feynman setup");
}
