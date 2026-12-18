import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { readJsonFile } from "../config/json-file.js";
import { getFeynmanAgentDir, getFeynmanHome } from "../config/paths.js";

export const PI_WEB_SEARCH_PROVIDERS = [
	"auto", "all", "openai", "brave", "parallel", "parallel-mcp", "tinyfish", "searchinfinity", "querit",
	"tavily", "you", "firecrawl", "jina", "searxng", "degoog", "duckduckgo", "perplexity", "gemini", "kimi", "exa",
	"kagi", "ollama", "anysearch", "xai", "mistral", "valyu", "bocha", "baizhi", "zai", "keenable", "ceramic",
	"deepseek", "linkup", "ninerouter", "cloudflare", "tabstack",
] as const;

export type PiWebSearchProvider = (typeof PI_WEB_SEARCH_PROVIDERS)[number];
export type PiWebSearchWorkflow = "none" | "summary-review";
export type PiWebAccessConfig = Record<string, unknown> & {
	route?: string;
	provider?: string;
	searchProvider?: string;
	workflow?: PiWebSearchWorkflow;
	perplexityApiKey?: string;
	exaApiKey?: string;
	geminiApiKey?: string;
	allowBrowserCookies?: boolean;
	browserCookies?: { profile?: string };
	customSearchProviders?: Record<string, unknown>;
};
export type PiWebAccessStatus = {
	configPath: string;
	configExists: boolean;
	searchProvider: string;
	requestProvider: string;
	workflow: PiWebSearchWorkflow;
	perplexityConfigured: boolean;
	exaConfigured: boolean;
	geminiApiConfigured: boolean;
	chromeProfile?: string;
	geminiBrowserEnabled: boolean;
	routeLabel: string;
	configuredKeys: string[];
	note: string;
};

const CUSTOM_PROVIDER_NAME = /^[a-z0-9][a-z0-9-]*$/;
const ROUTE_LABELS: Partial<Record<PiWebSearchProvider, string>> = { auto: "Auto", perplexity: "Perplexity", exa: "Exa", gemini: "Gemini" };
const nonEmpty = (value: unknown): string | undefined => (typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined);
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function getCustomSearchProviderNames(config: PiWebAccessConfig): string[] {
	if (!isPlainObject(config.customSearchProviders)) return [];
	return Object.entries(config.customSearchProviders)
		.filter(([name, entry]) =>
			CUSTOM_PROVIDER_NAME.test(name) &&
			!(PI_WEB_SEARCH_PROVIDERS as readonly string[]).includes(name) &&
			isPlainObject(entry),
		)
		.map(([name]) => name);
}

const normalizeProvider = (value: unknown, customProviders: readonly string[]): string | undefined => {
	if (typeof value !== "string") return undefined;
	if ((PI_WEB_SEARCH_PROVIDERS as readonly string[]).includes(value) || customProviders.includes(value)) return value;
	return undefined;
};

export function searchProviderKeyField(provider: PiWebSearchProvider): string | undefined {
	if (provider === "auto" || provider === "all" || provider === "duckduckgo" || provider === "kimi") return undefined;
	if (provider === "parallel-mcp") return "parallelApiKey";
	if (provider === "searxng") return "searxngBaseUrl";
	if (provider === "ninerouter") return "ninerouterBaseUrl";
	return `${provider}ApiKey`;
}

export function getPiWebSearchConfigPath(home?: string): string {
	return resolve(getFeynmanAgentDir(home ? resolve(home, ".feynman") : getFeynmanHome()), "web-search.json");
}

export function loadPiWebAccessConfig(configPath = getPiWebSearchConfigPath()): PiWebAccessConfig {
	if (!existsSync(configPath)) return {};
	try {
		const parsed = readJsonFile(configPath) as PiWebAccessConfig;
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

export function savePiWebAccessConfig(updates: Partial<Record<keyof PiWebAccessConfig, unknown>>, configPath = getPiWebSearchConfigPath()): void {
	const merged: Record<string, unknown> = { ...loadPiWebAccessConfig(configPath) };
	for (const [key, value] of Object.entries(updates)) {
		if (value === undefined) delete merged[key];
		else merged[key] = value;
	}
	mkdirSync(dirname(configPath), { recursive: true });
	writeFileSync(configPath, JSON.stringify(merged, null, 2) + "\n", "utf8");
	try { chmodSync(configPath, 0o600); } catch {}
}

export function getPiWebAccessStatus(config: PiWebAccessConfig = loadPiWebAccessConfig(), configPath = getPiWebSearchConfigPath()): PiWebAccessStatus {
	const customProviders = getCustomSearchProviderNames(config);
	const searchProvider = normalizeProvider(config.searchProvider, customProviders) ?? normalizeProvider(config.route, customProviders) ?? normalizeProvider(config.provider, customProviders) ?? "auto";
	const requestProvider = normalizeProvider(config.provider, customProviders) ?? normalizeProvider(config.route, customProviders) ?? searchProvider;
	const routeLabel = ROUTE_LABELS[searchProvider as PiWebSearchProvider] ?? searchProvider;
	const note = searchProvider === "auto"
		? "Pi web-access picks from the search providers you have keys or sign-ins for. Browser-cookie fallback is opt-in."
		: searchProvider === "all"
			? "Pi web-access searches every eligible provider at once."
			: `Pi web-access will use ${routeLabel} for search.`;
	return {
		configPath,
		configExists: existsSync(configPath),
		searchProvider,
		requestProvider,
		workflow: config.workflow === "summary-review" ? "summary-review" : "none",
		perplexityConfigured: Boolean(nonEmpty(config.perplexityApiKey)),
		exaConfigured: Boolean(nonEmpty(config.exaApiKey)),
		geminiApiConfigured: Boolean(nonEmpty(config.geminiApiKey)),
		chromeProfile: nonEmpty(config.browserCookies?.profile),
		geminiBrowserEnabled: config.allowBrowserCookies === true,
		configuredKeys: PI_WEB_SEARCH_PROVIDERS.filter((p) => {
			const field = searchProviderKeyField(p);
			return p !== "parallel-mcp" && field?.endsWith("ApiKey") && Boolean(nonEmpty(config[field]));
		}),
		routeLabel,
		note,
	};
}

export function formatPiWebAccessDoctorLines(status: PiWebAccessStatus = getPiWebAccessStatus()): string[] {
	return [
		"web access: pi-web-access",
		`  search route: ${status.routeLabel}`,
		`  request route: ${status.requestProvider}`,
		`  search workflow: ${status.workflow}`,
		`  saved api keys: ${status.configuredKeys.join(", ") || "none"}`,
		`  gemini browser fallback: ${status.geminiBrowserEnabled ? "enabled" : "disabled"}`,
		...(status.geminiBrowserEnabled && status.chromeProfile ? [`  gemini browser profile: ${status.chromeProfile}`] : []),
		`  config path: ${status.configPath}${status.configExists ? "" : " (not created yet)"}`,
		`  note: ${status.note}`,
		...(!status.configExists ? ["  hint: run `feynman search set <provider> [api-key]` to configure web search (`feynman search set` lists providers)"] : []),
	];
}
