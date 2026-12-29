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
	printPanel("Status do Feynman", ["Resumo da configuração atual do ambiente de pesquisa."]);
	printSection("Geral");
	for (const line of [
		`Modelo: ${s.model ?? "não configurado"}`,
		`Modelo válido: ${s.modelValid ? "sim" : "não"}`,
		`Modelos autenticados: ${s.authenticatedModelCount}`,
		`Provedores autenticados: ${s.authenticatedProviderCount}`,
		`Modelo recomendado: ${s.recommendedModel ?? "indisponível"}`,
		`alphaXiv: ${s.alphaLoggedIn ? s.alphaUser ?? "configurado" : "não configurado"}`,
		`Acesso à web: pi-web-access (${s.webRouteLabel})`,
		`Nível de serviço: ${getConfiguredServiceTier(options.settingsPath) ?? "não definido"}`,
		`Pré-visualização: ${s.previewConfigured ? "configurada" : "não configurada"}`,
		`Telemetria: ${isTelemetryDisabled() ? "desativada" : "ativada (metadados de uso anônimos, defina FEYNMAN_TELEMETRY=off para desativar)"}`,
	]) printInfo(line);
	printSection("Caminhos");
	printInfo(`Sessões: ${s.sessionDir}`);
	printSection("Ambiente de execução");
	printInfo(`Ambiente do Pi: ${s.piReady ? "disponível" : "arquivos ausentes"}`);
	printInfo(`Pandoc: ${s.pandocReady ? "disponível" : "ausente"}`);
	printInfo(`Pré-visualização no navegador: ${s.browserReady ? "disponível" : "ausente"}`);
	for (const entry of s.missingPiBits) printInfo(`  ausente: ${entry}`);
	if (s.modelGuidance.length > 0) {
		printSection("Próximos passos");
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

	printPanel("Diagnóstico do Feynman", ["Verifica a configuração, a autenticação, o ambiente", "de execução e os recursos de pré-visualização."]);
	console.log(`diretório de trabalho: ${options.workingDir}\ndiretório de sessões: ${options.sessionDir}\n`);

	const alphaStatus = await verifyAlphaAuthStatus({ getValidToken: getValidAlphaToken }).catch((error: unknown) => ({
		authenticated: false as const,
		error: error instanceof Error ? error.message : String(error),
	}));
	if (alphaStatus.authenticated) {
		console.log("autenticação no alphaXiv: ok");
		const name = ("name" in alphaStatus ? alphaStatus.name : undefined) ?? getAlphaUserName();
		if (name) console.log(`  usuário: ${name}`);
	} else if ("error" in alphaStatus) {
		console.log(`autenticação no alphaXiv: não verificada (${alphaStatus.error})`);
	} else {
		console.log(`autenticação no alphaXiv: ${isAlphaLoggedIn() ? "expirada, execute feynman alpha login" : "ausente"}`);
	}

	console.log(`modelos compatíveis: ${supportedModels.length}`);
	if (modelStatus.availableModels.length > 0) console.log(`  exemplos de modelos autenticados: ${modelStatus.availableModels.slice(0, 6).join(", ")}`);
	const defaultProvider = settings.getDefaultProvider();
	const defaultModel = settings.getDefaultModel();
	console.log(`modelo padrão: ${defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "não definido"}`);
	console.log(`modelo padrão válido: ${modelStatus.modelValid ? "sim" : "não"}`);
	console.log(`provedores autenticados: ${modelStatus.authenticatedProviderCount}`);
	console.log(`modelos autenticados: ${modelStatus.authenticatedModelCount}`);
	console.log(`nível de serviço: ${getConfiguredServiceTier(options.settingsPath) ?? "não definido"}`);
	console.log(`modelo recomendado: ${modelStatus.recommendedModel ?? "indisponível"}`);
	if (modelStatus.recommendedModelReason) console.log(`  motivo: ${modelStatus.recommendedModelReason}`);

	const modelsError = modelRuntime.getError();
	if (modelsError) {
		console.log("models.json: erro");
		for (const line of modelsError.split("\n")) console.log(`  ${line}`);
	} else {
		console.log(`models.json: ${getModelsJsonPath(options.authPath)}`);
		const missingApiKeyProviders = await findProvidersMissingApiKey(modelRuntime, options.authPath);
		if (missingApiKeyProviders.length > 0) {
			console.log(`  aviso: provedores sem apiKey: ${missingApiKeyProviders.join(", ")}`);
			console.log("  Para usar provedores personalizados com uma lista models[], defina apiKey em models.json ou salve uma chave de API.");
		}
	}

	console.log(`pandoc: ${pandocPath ?? "ausente"}`);
	if (process.platform === "win32") {
		const shellPath = settings.getShellPath();
		console.log(`bash: ${shellPath ? `${shellPath} (shellPath)` : findWindowsBash()?.path ?? `ausente. ${WINDOWS_BASH_MISSING_NOTICE}`}`);
	}
	console.log(`navegador para pré-visualização: ${browserPath ?? "ausente"}`);
	for (const line of formatPiWebAccessDoctorLines()) console.log(line);
	const quietStartup = settings.getQuietStartup();
	console.log(`inicialização silenciosa: ${quietStartup === "header" ? "apenas cabeçalho" : quietStartup === true ? "ativada" : "desativada"}`);
	console.log(`tema: ${settings.getThemeSetting() ?? "não definido"}`);
	if (modelStatus.missingPiBits.length > 0) {
		console.log("ambiente do Pi: arquivos ausentes");
		for (const entry of modelStatus.missingPiBits) console.log(`  ${entry}`);
	} else {
		console.log("ambiente do Pi: ok");
	}
	for (const line of modelStatus.modelGuidance) console.log(`próximo passo: ${line}`);
	console.log("dica de configuração: feynman setup");
}
