import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import {
	getCustomSearchProviderNames,
	getPiWebAccessStatus,
	getPiWebSearchConfigPath,
	loadPiWebAccessConfig,
	PI_WEB_SEARCH_PROVIDERS,
	savePiWebAccessConfig,
	searchProviderKeyField,
	type PiWebAccessConfig,
	type PiWebSearchProvider,
} from "../pi/web-access.js";
import { printInfo, printKeyValue } from "../ui/terminal.js";

export const searchSetUsage = (lang = resolveActiveLanguage()): string =>
	t(
		`Usage: feynman search set <provider> [api-key]\nProviders: ${PI_WEB_SEARCH_PROVIDERS.join(", ")}`,
		`Uso: feynman search set <provedor> [chave-de-api]\nProvedores: ${PI_WEB_SEARCH_PROVIDERS.join(", ")}`,
		lang,
	);

export function printSearchStatus(status = getPiWebAccessStatus(), lang = resolveActiveLanguage()): void {
	printKeyValue(t("Managed by", "Gerenciado por", lang), "pi-web-access", { status: "muted", inline: true });
	printKeyValue(t("Search route", "Rota de busca", lang), status.routeLabel, { status: "ok", inline: true });
	printKeyValue(t("Request route", "Rota de requisições", lang), status.requestProvider, { status: "muted", inline: true });
	printKeyValue(t("Search workflow", "Fluxo de busca", lang), status.workflow === "none" ? t("none", "nenhum", lang) : status.workflow, { status: "muted", inline: true });
	printKeyValue(t("Saved API keys", "Chaves de API salvas", lang), status.configuredKeys.join(", ") || t("none", "nenhuma", lang), { status: status.configuredKeys.length > 0 ? "ok" : "muted", inline: true });
	printKeyValue(
		t("Gemini browser fallback", "Fallback do Gemini no navegador", lang),
		status.geminiBrowserEnabled ? t("enabled", "ativado", lang) : t("disabled", "desativado", lang),
		{ status: "muted", inline: true },
	);
	if (status.geminiBrowserEnabled && status.chromeProfile) {
		printKeyValue(t("Gemini browser profile", "Perfil do navegador para o Gemini", lang), status.chromeProfile, { status: "muted", inline: true });
	}
	printKeyValue(
		t("Config path", "Arquivo de configuração", lang),
		`${status.configPath}${status.configExists ? "" : t(" (not created yet)", " (ainda não criado)", lang)}`,
		{ status: status.configExists ? "ok" : "warn", inline: true },
	);
	if (!status.configExists) {
		console.log("");
		printInfo(t("Not configured yet. Run one of:", "A busca ainda não está configurada. Execute um destes comandos:", lang));
		printInfo("  feynman search set auto");
		printInfo(t(
			"  feynman search set <provider> <api-key>   (for example exa, brave, tavily, perplexity)",
			"  feynman search set <provedor> <chave-de-api>   (por exemplo, exa, brave, tavily, perplexity)",
			lang,
		));
	}
}

export function setSearchProvider(provider: string, apiKey?: string, configPath = getPiWebSearchConfigPath()): void {
	const lang = resolveActiveLanguage();
	const isBuiltin = (PI_WEB_SEARCH_PROVIDERS as readonly string[]).includes(provider);
	const isCustom = !isBuiltin && getCustomSearchProviderNames(loadPiWebAccessConfig(configPath)).includes(provider);
	if (!isBuiltin && !isCustom) throw new Error(searchSetUsage(lang));
	const keyField = isBuiltin ? searchProviderKeyField(provider as PiWebSearchProvider) : undefined;
	if (apiKey !== undefined && !keyField) {
		throw new Error(
			t(
				`${provider} takes no API key. Usage: feynman search set ${provider}`,
				`${provider} não aceita chave de API. Uso: feynman search set ${provider}`,
				lang,
			),
		);
	}
	const updates: Partial<Record<keyof PiWebAccessConfig, unknown>> = {
		provider,
		searchProvider: provider,
		workflow: "none",
		allowBrowserCookies: false,
		route: undefined,
		...(keyField && apiKey !== undefined ? { [keyField]: apiKey } : {}),
	};
	savePiWebAccessConfig(updates, configPath);
	const status = getPiWebAccessStatus(loadPiWebAccessConfig(configPath), configPath);
	console.log(
		t(
			`Web search provider set to ${status.routeLabel}.\nConfig path: ${status.configPath}`,
			`Provedor de busca na web definido como ${status.routeLabel}.\nArquivo de configuração: ${status.configPath}`,
			lang,
		),
	);
}

export function clearSearchConfig(): void {
	const lang = resolveActiveLanguage();
	savePiWebAccessConfig({ provider: undefined, searchProvider: undefined, route: undefined, workflow: "none", allowBrowserCookies: false });
	const status = getPiWebAccessStatus();
	console.log(
		t(
			`Web search provider reset to ${status.routeLabel}.\nConfig path: ${status.configPath}`,
			`Provedor de busca na web restaurado para ${status.routeLabel}.\nArquivo de configuração: ${status.configPath}`,
			lang,
		),
	);
}
