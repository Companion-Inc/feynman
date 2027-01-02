import { getUserName as getAlphaUserName, isLoggedIn as isAlphaLoggedIn } from "@companion-ai/alpha-hub/lib";
import { getValidToken as getValidAlphaToken } from "@companion-ai/alpha-hub/lib/auth";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { LANGUAGE_LABELS, resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { verifyAlphaAuthStatus } from "../alpha-auth-status.js";
import { buildModelStatusSnapshotFromRecords, getAvailableModelRecords, getSupportedModelRecords } from "../model/catalog.js";
import { readCurrentModelSpec } from "../model/commands.js";
import { createModelRuntime, getModelsJsonPath } from "../model/registry.js";
import { getConfiguredServiceTier } from "../model/service-tier.js";
import { findWindowsBash, getWindowsBashMissingNotice, validatePiInstallation } from "../pi/runtime.js";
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
	const lang = resolveActiveLanguage({ settingsPath: options.settingsPath });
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
		webRouteLabel: getPiWebAccessStatus(undefined, undefined, lang).routeLabel,
		previewConfigured: Boolean(pandocPath),
		sessionDir: options.sessionDir,
		pandocReady: Boolean(pandocPath),
		browserReady: Boolean(browserPath),
		piReady: missingPiBits.length === 0,
		missingPiBits,
	};
}

export async function runStatus(options: DoctorOptions): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath: options.settingsPath });
	const s = await collectStatusSnapshot(options);
	printPanel(
		t("Feynman Status", "Status do Feynman", lang),
		[t("Current setup summary for the research shell.", "Resumo da configuração atual do ambiente de pesquisa.", lang)],
	);
	printSection(t("Core", "Geral", lang));
	for (const line of [
		`${t("Language", "Idioma", lang)}: ${LANGUAGE_LABELS[lang]} (${lang})`,
		`${t("Model", "Modelo", lang)}: ${s.model ?? t("not configured", "não configurado", lang)}`,
		`${t("Model valid", "Modelo válido", lang)}: ${s.modelValid ? t("yes", "sim", lang) : t("no", "não", lang)}`,
		`${t("Authenticated models", "Modelos autenticados", lang)}: ${s.authenticatedModelCount}`,
		`${t("Authenticated providers", "Provedores autenticados", lang)}: ${s.authenticatedProviderCount}`,
		`${t("Recommended model", "Modelo recomendado", lang)}: ${s.recommendedModel ?? t("not available", "indisponível", lang)}`,
		`alphaXiv: ${s.alphaLoggedIn ? s.alphaUser ?? t("configured", "configurado", lang) : t("not configured", "não configurado", lang)}`,
		`${t("Web access", "Acesso à web", lang)}: pi-web-access (${s.webRouteLabel})`,
		`${t("Service tier", "Nível de serviço", lang)}: ${getConfiguredServiceTier(options.settingsPath) ?? t("not set", "não definido", lang)}`,
		`${t("Preview", "Pré-visualização", lang)}: ${s.previewConfigured ? t("configured", "configurada", lang) : t("not configured", "não configurada", lang)}`,
		`${t("Telemetry", "Telemetria", lang)}: ${isTelemetryDisabled()
			? t("off", "desativada", lang)
			: t(
					"on (anonymous usage metadata; set FEYNMAN_TELEMETRY=off to disable)",
					"ativada (metadados anônimos; defina FEYNMAN_TELEMETRY=off para desativar)",
					lang,
				)}`,
	]) printInfo(line);
	printSection(t("Paths", "Caminhos", lang));
	printInfo(`${t("Sessions", "Sessões", lang)}: ${s.sessionDir}`);
	printSection(t("Runtime", "Ambiente de execução", lang));
	printInfo(`${t("Pi runtime", "Ambiente do Pi", lang)}: ${s.piReady ? t("ready", "disponível", lang) : t("missing files", "arquivos ausentes", lang)}`);
	printInfo(`Pandoc: ${s.pandocReady ? t("ready", "disponível", lang) : t("missing", "ausente", lang)}`);
	printInfo(`${t("Browser preview", "Pré-visualização no navegador", lang)}: ${s.browserReady ? t("ready", "disponível", lang) : t("missing", "ausente", lang)}`);
	for (const entry of s.missingPiBits) printInfo(`  ${t("missing", "ausente", lang)}: ${entry}`);
	if (s.modelGuidance.length > 0) {
		printSection(t("Next Steps", "Próximos passos", lang));
		for (const line of s.modelGuidance) printInfo(line);
	}
}

export async function runDoctor(options: DoctorOptions): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath: options.settingsPath });
	const { settings } = await openGlobalSettings(options.settingsPath, { cwd: options.workingDir });
	const modelRuntime = await createModelRuntime(options.authPath);
	const supportedModels = await getSupportedModelRecords(options.authPath);
	const modelStatus = await collectStatusSnapshot(options);
	const pandocPath = resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS);
	const browserPath = process.env.PUPPETEER_EXECUTABLE_PATH ?? resolveBrowser();

	printPanel(
		t("Feynman Doctor", "Diagnóstico do Feynman", lang),
		[t(
			"Checks config, auth, runtime wiring, and preview dependencies.",
			"Verifica configuração, autenticação, Pi e pré-visualização.",
			lang,
		)],
	);
	console.log(`${t("working dir", "pasta de trabalho", lang)}: ${options.workingDir}\n${t("session dir", "pasta de sessões", lang)}: ${options.sessionDir}\n${t("language", "idioma", lang)}: ${LANGUAGE_LABELS[lang]} (${lang})\n`);

	const alphaStatus = await verifyAlphaAuthStatus({ getValidToken: getValidAlphaToken }).catch((error: unknown) => ({
		authenticated: false as const,
		error: error instanceof Error ? error.message : String(error),
	}));
	if (alphaStatus.authenticated) {
		console.log(t("alphaXiv auth: ok", "autenticação no alphaXiv: ok", lang));
		const name = ("name" in alphaStatus ? alphaStatus.name : undefined) ?? getAlphaUserName();
		if (name) console.log(`  ${t("user", "usuário", lang)}: ${name}`);
	} else if ("error" in alphaStatus) {
		console.log(t(`alphaXiv auth: unverified (${alphaStatus.error})`, `autenticação no alphaXiv: não verificada (${alphaStatus.error})`, lang));
	} else {
		console.log(t(
			`alphaXiv auth: ${isAlphaLoggedIn() ? "expired, run feynman alpha login" : "missing"}`,
			`autenticação no alphaXiv: ${isAlphaLoggedIn() ? "expirada, execute feynman alpha login" : "ausente"}`,
			lang,
		));
	}

	console.log(`${t("supported models", "modelos compatíveis", lang)}: ${supportedModels.length}`);
	if (modelStatus.availableModels.length > 0) {
		console.log(`  ${t("authenticated sample", "exemplos de modelos autenticados", lang)}: ${modelStatus.availableModels.slice(0, 6).join(", ")}`);
	}
	const defaultProvider = settings.getDefaultProvider();
	const defaultModel = settings.getDefaultModel();
	console.log(`${t("default model", "modelo padrão", lang)}: ${defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : t("not set", "não definido", lang)}`);
	console.log(`${t("default model valid", "modelo padrão válido", lang)}: ${modelStatus.modelValid ? t("yes", "sim", lang) : t("no", "não", lang)}`);
	console.log(`${t("authenticated providers", "provedores autenticados", lang)}: ${modelStatus.authenticatedProviderCount}`);
	console.log(`${t("authenticated models", "modelos autenticados", lang)}: ${modelStatus.authenticatedModelCount}`);
	console.log(`${t("service tier", "nível de serviço", lang)}: ${getConfiguredServiceTier(options.settingsPath) ?? t("not set", "não definido", lang)}`);
	console.log(`${t("recommended model", "modelo recomendado", lang)}: ${modelStatus.recommendedModel ?? t("not available", "indisponível", lang)}`);
	if (modelStatus.recommendedModelReason) console.log(`  ${t("why", "motivo", lang)}: ${modelStatus.recommendedModelReason}`);

	const modelsError = modelRuntime.getError();
	if (modelsError) {
		console.log(t("models.json: error", "models.json: erro", lang));
		for (const line of modelsError.split("\n")) console.log(`  ${line}`);
	} else {
		console.log(`models.json: ${getModelsJsonPath(options.authPath)}`);
		const missingApiKeyProviders = await findProvidersMissingApiKey(modelRuntime, options.authPath);
		if (missingApiKeyProviders.length > 0) {
			console.log(`  ${t("warning: provider(s) missing apiKey", "aviso: provedores sem apiKey", lang)}: ${missingApiKeyProviders.join(", ")}`);
			console.log(t(
				"  note: custom providers with a models[] list need an apiKey in models.json or a stored key to be available.",
				"  nota: provedores personalizados com models[] precisam de apiKey em models.json ou de uma chave salva.",
				lang,
			));
		}
	}

	console.log(`pandoc: ${pandocPath ?? t("missing", "ausente", lang)}`);
	if (process.platform === "win32") {
		const shellPath = settings.getShellPath();
		console.log(`bash: ${shellPath ? `${shellPath} (shellPath)` : findWindowsBash()?.path ?? `${t("missing", "ausente", lang)}. ${getWindowsBashMissingNotice(lang)}`}`);
	}
	console.log(`${t("browser preview runtime", "navegador para pré-visualização", lang)}: ${browserPath ?? t("missing", "ausente", lang)}`);
	for (const line of formatPiWebAccessDoctorLines(undefined, lang)) console.log(line);
	const quietStartup = settings.getQuietStartup();
	console.log(`${t("quiet startup", "inicialização silenciosa", lang)}: ${quietStartup === "header" ? t("header only", "apenas cabeçalho", lang) : quietStartup === true ? t("enabled", "ativada", lang) : t("disabled", "desativada", lang)}`);
	console.log(`${t("theme", "tema", lang)}: ${settings.getThemeSetting() ?? t("not set", "não definido", lang)}`);
	if (modelStatus.missingPiBits.length > 0) {
		console.log(t("pi runtime: missing files", "ambiente do Pi: arquivos ausentes", lang));
		for (const entry of modelStatus.missingPiBits) console.log(`  ${entry}`);
	} else {
		console.log(t("pi runtime: ok", "ambiente do Pi: ok", lang));
	}
	for (const line of modelStatus.modelGuidance) console.log(`${t("next step", "próximo passo", lang)}: ${line}`);
	console.log(`${t("setup hint", "dica de configuração", lang)}: feynman setup`);
}
