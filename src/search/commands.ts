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

export const searchSetUsage = (): string => `Uso: feynman search set <provedor> [chave-de-api]\nProvedores: ${PI_WEB_SEARCH_PROVIDERS.join(", ")}`;

export function printSearchStatus(status = getPiWebAccessStatus()): void {
	for (const line of [
		"Gerenciado por: pi-web-access",
		`Rota de busca: ${status.routeLabel}`,
		`Rota de requisições: ${status.requestProvider}`,
		`Fluxo de busca: ${status.workflow === "none" ? "nenhum" : status.workflow}`,
		`Chaves de API salvas: ${status.configuredKeys.join(", ") || "nenhuma"}`,
		`Uso do Gemini no navegador como alternativa: ${status.geminiBrowserEnabled ? "ativado" : "desativado"}`,
		...(status.geminiBrowserEnabled && status.chromeProfile ? [`Perfil do navegador para o Gemini: ${status.chromeProfile}`] : []),
		`Arquivo de configuração: ${status.configPath}${status.configExists ? "" : " (ainda não criado)"}`,
		...(!status.configExists ? [
			"A busca ainda não está configurada. Execute um destes comandos:",
			"  feynman search set auto",
			"  feynman search set <provedor> <chave-de-api>   (por exemplo, exa, brave, tavily, perplexity)",
		] : []),
	]) printInfo(line);
}

export function setSearchProvider(provider: string, apiKey?: string, configPath = getPiWebSearchConfigPath()): void {
	const isBuiltin = (PI_WEB_SEARCH_PROVIDERS as readonly string[]).includes(provider);
	const isCustom = !isBuiltin && getCustomSearchProviderNames(loadPiWebAccessConfig(configPath)).includes(provider);
	if (!isBuiltin && !isCustom) throw new Error(searchSetUsage());
	const keyField = isBuiltin ? searchProviderKeyField(provider as PiWebSearchProvider) : undefined;
	if (apiKey !== undefined && !keyField) throw new Error(`${provider} não aceita chave de API. Uso: feynman search set ${provider}`);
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
	console.log(`Provedor de busca na web definido como ${status.routeLabel}.\nArquivo de configuração: ${status.configPath}`);
}

export function clearSearchConfig(): void {
	savePiWebAccessConfig({ provider: undefined, searchProvider: undefined, route: undefined, workflow: "none", allowBrowserCookies: false });
	const status = getPiWebAccessStatus();
	console.log(`Provedor de busca na web redefinido como ${status.routeLabel}.\nArquivo de configuração: ${status.configPath}`);
}
