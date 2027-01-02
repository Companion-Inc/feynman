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
import { printInfo, printKeyValue, printPanel, printSection } from "../ui/terminal.js";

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
	const telemetryOff = isTelemetryDisabled();
	printPanel(
		t("Feynman Status", "Status do Feynman", lang),
		[t("Current setup summary for the research shell.", "Resumo da configuração atual do ambiente de pesquisa.", lang)],
		lang === "pt-BR" ? "PT-BR" : "EN",
	);
	printSection(t("Core", "Geral", lang));
	printKeyValue(t("Language", "Idioma", lang), `${LANGUAGE_LABELS[lang]} (${lang})`, { status: "ok" });
	printKeyValue(
		t("Model", "Modelo", lang),
		s.model ?? t("not configured", "não configurado", lang),
		{ status: s.model && s.modelValid ? "ok" : "warn" },
	);
	printKeyValue(
		t("Model valid", "Modelo válido", lang),
		s.modelValid ? t("yes", "sim", lang) : t("no", "não", lang),
		{ status: s.modelValid ? "ok" : "warn" },
	);
	printKeyValue(
		t("Authenticated", "Autenticados", lang),
		t(
			`${s.authenticatedModelCount} models · ${s.authenticatedProviderCount} providers`,
			`${s.authenticatedModelCount} modelos · ${s.authenticatedProviderCount} provedores`,
			lang,
		),
		{ status: s.authenticatedModelCount > 0 ? "ok" : "warn" },
	);
	printKeyValue(
		t("Recommended model", "Modelo recomendado", lang),
		s.recommendedModel ?? t("not available", "indisponível", lang),
		{ status: s.recommendedModel ? "muted" : "warn" },
	);
	printKeyValue(
		"alphaXiv",
		s.alphaLoggedIn ? s.alphaUser ?? t("configured", "configurado", lang) : t("not configured", "não configurado", lang),
		{ status: s.alphaLoggedIn ? "ok" : "muted" },
	);
	printKeyValue(t("Web access", "Acesso à web", lang), `pi-web-access (${s.webRouteLabel})`, { status: "ok" });
	printKeyValue(t("Service tier", "Nível de serviço", lang), getConfiguredServiceTier(options.settingsPath) ?? t("not set", "não definido", lang), { status: "muted" });
	printKeyValue(
		t("Preview", "Pré-visualização", lang),
		s.previewConfigured ? t("configured", "configurada", lang) : t("not configured", "não configurada", lang),
		{ status: s.previewConfigured ? "ok" : "muted" },
	);
	printKeyValue(
		t("Telemetry", "Telemetria", lang),
		telemetryOff
			? t("off", "desativada", lang)
			: t("on (FEYNMAN_TELEMETRY=off to disable)", "ativada (FEYNMAN_TELEMETRY=off desativa)", lang),
		{ status: "muted" },
	);

	printSection(t("Paths", "Caminhos", lang));
	printKeyValue(t("Sessions", "Sessões", lang), s.sessionDir, { status: "muted", inline: true });

	printSection(t("Runtime", "Ambiente de execução", lang));
	printKeyValue(t("Pi runtime", "Ambiente do Pi", lang), s.piReady ? t("ready", "disponível", lang) : t("missing files", "arquivos ausentes", lang), { status: s.piReady ? "ok" : "error" });
	printKeyValue("Pandoc", s.pandocReady ? t("ready", "disponível", lang) : t("missing", "ausente", lang), { status: s.pandocReady ? "ok" : "warn" });
	printKeyValue(t("Browser preview", "Prévia no navegador", lang), s.browserReady ? t("ready", "disponível", lang) : t("missing", "ausente", lang), { status: s.browserReady ? "ok" : "warn" });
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
		lang === "pt-BR" ? "PT-BR" : "EN",
	);

	printSection(t("Workspace", "Ambiente", lang));
	printKeyValue(t("working dir", "pasta de trabalho", lang), options.workingDir, { status: "muted" });
	printKeyValue(t("session dir", "pasta de sessões", lang), options.sessionDir, { status: "muted" });
	printKeyValue(t("language", "idioma", lang), `${LANGUAGE_LABELS[lang]} (${lang})`, { status: "ok" });

	printSection(t("Authentication & Models", "Autenticação e modelos", lang));
	const alphaStatus = await verifyAlphaAuthStatus({ getValidToken: getValidAlphaToken }).catch((error: unknown) => ({
		authenticated: false as const,
		error: error instanceof Error ? error.message : String(error),
	}));
	if (alphaStatus.authenticated) {
		printKeyValue(t("alphaXiv auth", "autenticação alphaXiv", lang), "ok", { status: "ok" });
		const name = ("name" in alphaStatus ? alphaStatus.name : undefined) ?? getAlphaUserName();
		if (name) printInfo(`    ${t("user", "usuário", lang)}: ${name}`);
	} else if ("error" in alphaStatus) {
		printKeyValue(t("alphaXiv auth", "autenticação alphaXiv", lang), t(`unverified (${alphaStatus.error})`, `não verificada (${alphaStatus.error})`, lang), { status: "warn" });
	} else {
		printKeyValue(
			t("alphaXiv auth", "autenticação alphaXiv", lang),
			isAlphaLoggedIn() ? t("expired, run feynman alpha login", "expirada, execute feynman alpha login", lang) : t("missing", "ausente", lang),
			{ status: isAlphaLoggedIn() ? "warn" : "muted" },
		);
	}

	printKeyValue(t("supported models", "modelos compatíveis", lang), String(supportedModels.length), { status: "muted" });
	if (modelStatus.availableModels.length > 0) {
		printInfo(`    ${t("authenticated sample", "exemplos autenticados", lang)}: ${modelStatus.availableModels.slice(0, 6).join(", ")}`);
	}
	const defaultProvider = settings.getDefaultProvider();
	const defaultModel = settings.getDefaultModel();
	printKeyValue(
		t("default model", "modelo padrão", lang),
		defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : t("not set", "não definido", lang),
		{ status: defaultProvider && defaultModel && modelStatus.modelValid ? "ok" : "warn" },
	);
	printKeyValue(t("default model valid", "modelo padrão válido", lang), modelStatus.modelValid ? t("yes", "sim", lang) : t("no", "não", lang), { status: modelStatus.modelValid ? "ok" : "warn" });
	printKeyValue(t("authenticated providers", "provedores autenticados", lang), String(modelStatus.authenticatedProviderCount), { status: modelStatus.authenticatedProviderCount > 0 ? "ok" : "warn" });
	printKeyValue(t("authenticated models", "modelos autenticados", lang), String(modelStatus.authenticatedModelCount), { status: modelStatus.authenticatedModelCount > 0 ? "ok" : "warn" });
	printKeyValue(t("service tier", "nível de serviço", lang), getConfiguredServiceTier(options.settingsPath) ?? t("not set", "não definido", lang), { status: "muted" });
	printKeyValue(t("recommended model", "modelo recomendado", lang), modelStatus.recommendedModel ?? t("not available", "indisponível", lang), { status: "muted" });
	if (modelStatus.recommendedModelReason) printInfo(`    ${t("why", "motivo", lang)}: ${modelStatus.recommendedModelReason}`);

	const modelsError = modelRuntime.getError();
	if (modelsError) {
		printKeyValue("models.json", t("error", "erro", lang), { status: "error" });
		for (const line of modelsError.split("\n")) printInfo(`    ${line}`);
	} else {
		printKeyValue("models.json", getModelsJsonPath(options.authPath), { status: "muted" });
		const missingApiKeyProviders = await findProvidersMissingApiKey(modelRuntime, options.authPath);
		if (missingApiKeyProviders.length > 0) {
			console.log(`  ${t("warning: provider(s) missing apiKey", "aviso: provedores sem apiKey", lang)}: ${missingApiKeyProviders.join(", ")}`);
			printInfo(t(
				"  note: custom providers with a models[] list need an apiKey in models.json or a stored key to be available.",
				"  nota: provedores personalizados com models[] precisam de apiKey em models.json ou de uma chave salva.",
				lang,
			));
		}
	}

	printSection(t("Runtime & Display", "Execução e interface", lang));
	printKeyValue("pandoc", pandocPath ?? t("missing", "ausente", lang), { status: pandocPath ? "ok" : "warn" });
	if (process.platform === "win32") {
		const shellPath = settings.getShellPath();
		printKeyValue("bash", shellPath ? `${shellPath} (shellPath)` : findWindowsBash()?.path ?? `${t("missing", "ausente", lang)}. ${getWindowsBashMissingNotice(lang)}`, { status: shellPath || findWindowsBash() ? "ok" : "error" });
	}
	printKeyValue(t("browser preview", "prévia no navegador", lang), browserPath ?? t("missing", "ausente", lang), { status: browserPath ? "ok" : "warn" });
	for (const line of formatPiWebAccessDoctorLines(undefined, lang)) printInfo(line);
	const quietStartup = settings.getQuietStartup();
	console.log(`${t("quiet startup", "inicialização silenciosa", lang)}: ${quietStartup === "header" ? t("header only", "apenas cabeçalho", lang) : quietStartup === true ? t("enabled", "ativada", lang) : t("disabled", "desativada", lang)}`);
	printKeyValue(t("theme", "tema", lang), settings.getThemeSetting() ?? t("not set", "não definido", lang), { status: "muted" });
	if (modelStatus.missingPiBits.length > 0) {
		printKeyValue(t("pi runtime", "ambiente do Pi", lang), t("missing files", "arquivos ausentes", lang), { status: "error" });
		for (const entry of modelStatus.missingPiBits) printInfo(`    ${entry}`);
	} else {
		printKeyValue(t("pi runtime", "ambiente do Pi", lang), "ok", { status: "ok" });
	}

	if (modelStatus.modelGuidance.length > 0) {
		printSection(t("Next Steps", "Próximos passos", lang));
		for (const line of modelStatus.modelGuidance) printInfo(line);
	}
	console.log("");
	printInfo(`${t("setup hint", "dica de configuração", lang)}: feynman setup`);
}
