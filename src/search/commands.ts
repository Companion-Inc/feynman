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

export const searchSetUsage = (): string => `Usage: feynman search set <provider> [api-key]\nProviders: ${PI_WEB_SEARCH_PROVIDERS.join(", ")}`;

export function printSearchStatus(status = getPiWebAccessStatus()): void {
	for (const line of [
		"Managed by: pi-web-access",
		`Search route: ${status.routeLabel}`,
		`Request route: ${status.requestProvider}`,
		`Search workflow: ${status.workflow}`,
		`Saved API keys: ${status.configuredKeys.join(", ") || "none"}`,
		`Gemini browser fallback: ${status.geminiBrowserEnabled ? "enabled" : "disabled"}`,
		...(status.geminiBrowserEnabled && status.chromeProfile ? [`Gemini browser profile: ${status.chromeProfile}`] : []),
		`Config path: ${status.configPath}${status.configExists ? "" : " (not created yet)"}`,
		...(!status.configExists ? [
			"Not configured yet. Run one of:",
			"  feynman search set auto",
			"  feynman search set <provider> <api-key>   (for example exa, brave, tavily, perplexity)",
		] : []),
	]) printInfo(line);
}

export function setSearchProvider(provider: string, apiKey?: string, configPath = getPiWebSearchConfigPath()): void {
	const isBuiltin = (PI_WEB_SEARCH_PROVIDERS as readonly string[]).includes(provider);
	const isCustom = !isBuiltin && getCustomSearchProviderNames(loadPiWebAccessConfig(configPath)).includes(provider);
	if (!isBuiltin && !isCustom) throw new Error(searchSetUsage());
	const keyField = isBuiltin ? searchProviderKeyField(provider as PiWebSearchProvider) : undefined;
	if (apiKey !== undefined && !keyField) throw new Error(`${provider} takes no API key. Usage: feynman search set ${provider}`);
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
	console.log(`Web search provider set to ${status.routeLabel}.\nConfig path: ${status.configPath}`);
}

export function clearSearchConfig(): void {
	savePiWebAccessConfig({ provider: undefined, searchProvider: undefined, route: undefined, workflow: "none", allowBrowserCookies: false });
	const status = getPiWebAccessStatus();
	console.log(`Web search provider reset to ${status.routeLabel}.\nConfig path: ${status.configPath}`);
}
