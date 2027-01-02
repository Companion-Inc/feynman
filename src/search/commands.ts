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
import { printInfo } from "../ui/terminal.js";

export const searchSetUsage = (lang = resolveActiveLanguage()): string =>
	t(
		`Usage: feynman search set <provider> [api-key]\nProviders: ${PI_WEB_SEARCH_PROVIDERS.join(", ")}`,
		`Uso: feynman search set <provedor> [chave-de-api]\nProvedores: ${PI_WEB_SEARCH_PROVIDERS.join(", ")}`,
		lang,
	);

export function printSearchStatus(status = getPiWebAccessStatus(), lang = resolveActiveLanguage()): void {
	const lines = [
		t("Managed by: pi-web-access", "Gerenciado por: pi-web-access", lang),
		t(`Search route: ${status.routeLabel}`, `Rota de busca: ${status.routeLabel}`, lang),
		t(`Request route: ${status.requestProvider}`, `Rota de requisições: ${status.requestProvider}`, lang),
		t(`Search workflow: ${status.workflow}`, `Fluxo de busca: ${status.workflow === "none" ? "nenhum" : status.workflow}`, lang),
		t(`Saved API keys: ${status.configuredKeys.join(", ") || "none"}`, `Chaves de API salvas: ${status.configuredKeys.join(", ") || "nenhuma"}`, lang),
		t(
			`Gemini browser fallback: ${status.geminiBrowserEnabled ? "enabled" : "disabled"}`,
			`Fallback do Gemini no navegador: ${status.geminiBrowserEnabled ? "ativado" : "desativado"}`,
			lang,
		),
		...(status.geminiBrowserEnabled && status.chromeProfile
			? [t(`Gemini browser profile: ${status.chromeProfile}`, `Perfil do navegador para o Gemini: ${status.chromeProfile}`, lang)]
			: []),
		t(
			`Config path: ${status.configPath}${status.configExists ? "" : " (not created yet)"}`,
			`Arquivo de configuração: ${status.configPath}${status.configExists ? "" : " (ainda não criado)"}`,
			lang,
		),
		...(!status.configExists
			? [
					t("Not configured yet. Run one of:", "A busca ainda não está configurada. Execute um destes comandos:", lang),
					"  feynman search set auto",
					t(
						"  feynman search set <provider> <api-key>   (for example exa, brave, tavily, perplexity)",
						"  feynman search set <provedor> <chave-de-api>   (por exemplo, exa, brave, tavily, perplexity)",
						lang,
					),
				]
			: []),
	];
	for (const line of lines) printInfo(line);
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
