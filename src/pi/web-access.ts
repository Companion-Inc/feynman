import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { readJsonFile } from "../config/json-file.js";
import { getFeynmanAgentDir, getFeynmanHome } from "../config/paths.js";

export const PI_WEB_SEARCH_PROVIDERS = [
	"auto", "all", "openai", "brave", "parallel", "parallel-mcp", "tinyfish", "search1api", "searchinfinity", "querit",
	"tavily", "you", "firecrawl", "jina", "searxng", "degoog", "duckduckgo", "perplexity", "gemini", "kimi", "exa",
	"serpdive", "kagi", "ollama", "anysearch", "xai", "mistral", "brightdata", "serpbase", "serpapi", "serper", "serply",
	"valyu", "bocha", "xcrawl", "baizhi", "zai", "keenable", "ceramic", "deepseek", "linkup", "ninerouter",
	"cloudflare", "searchapi", "outcrawl", "sofya", "tabstack", "specstream", "autom", "cloro",
] as const;

export type PiWebSearchProvider = (typeof PI_WEB_SEARCH_PROVIDERS)[number];
export type PiWebSearchWorkflow = "none" | "summary-review";
export type PiWebAccessConfig = Record<string, unknown> & {
	route?: PiWebSearchProvider;
	provider?: PiWebSearchProvider;
	searchProvider?: PiWebSearchProvider;
	workflow?: PiWebSearchWorkflow;
	perplexityApiKey?: string;
	exaApiKey?: string;
	geminiApiKey?: string;
	allowBrowserCookies?: boolean;
	browserCookies?: { profile?: string };
};
export type PiWebAccessStatus = {
	configPath: string;
	configExists: boolean;
	searchProvider: PiWebSearchProvider;
	requestProvider: PiWebSearchProvider;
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

const ROUTE_LABELS: Partial<Record<PiWebSearchProvider, string>> = { auto: "Auto", perplexity: "Perplexity", exa: "Exa", gemini: "Gemini" };
const nonEmpty = (value: unknown): string | undefined => (typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined);
const normalizeProvider = (value: unknown): PiWebSearchProvider | undefined =>
	(PI_WEB_SEARCH_PROVIDERS as readonly unknown[]).includes(value) ? (value as PiWebSearchProvider) : undefined;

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
	const searchProvider = normalizeProvider(config.searchProvider) ?? normalizeProvider(config.route) ?? normalizeProvider(config.provider) ?? "auto";
	const requestProvider = normalizeProvider(config.provider) ?? normalizeProvider(config.route) ?? searchProvider;
	const routeLabel = ROUTE_LABELS[searchProvider] ?? searchProvider;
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
