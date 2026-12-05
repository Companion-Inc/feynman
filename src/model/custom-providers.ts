import { exec as execCallback } from "node:child_process";
import { promisify } from "node:util";

import { promptChoice, promptText } from "../setup/prompts.js";
import { printInfo, printSection, printSuccess, printWarning } from "../ui/terminal.js";
import { apiKeyReference } from "./models-json.js";
import { createModelRuntime } from "./registry.js";

const exec = promisify(execCallback);

export type CustomProviderSetup = {
	providerId: string;
	modelIds: string[];
	baseUrl: string;
	api: "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";
	apiKeyConfig: string;
	authHeader: boolean;
};

export const normalizeProviderId = (value: string) => value.trim().toLowerCase().replace(/\s+/g, "-");
export const isLocalBaseUrl = (baseUrl: string) => /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(baseUrl);
const normalizeModelIds = (value: string) => Array.from(new Set(value.split(",").map((e) => e.trim()).filter(Boolean)));

function normalizeCustomProviderBaseUrl(api: CustomProviderSetup["api"], baseUrl: string): { baseUrl: string; note?: string } {
	const normalized = baseUrl.trim().replace(/\/+$/, "");
	return normalized && api === "anthropic-messages" && /\/v1$/i.test(normalized)
		? { baseUrl: normalized.replace(/\/v1$/i, ""), note: "Stripped trailing /v1 for Anthropic mode." }
		: { baseUrl: normalized };
}

async function resolveApiKeyConfig(apiKeyConfig: string): Promise<string | undefined> {
	const trimmed = apiKeyConfig.trim();
	if (!trimmed) return undefined;
	if (trimmed.startsWith("!")) {
		const command = trimmed.slice(1).trim();
		if (!command) return undefined;
		const shell = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : process.env.SHELL || "/bin/sh";
		try { return (await exec(command, { shell, maxBuffer: 1024 * 1024 })).stdout.trim() || undefined; } catch { return undefined; }
	}
	const envValue = process.env[trimmed.replace(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/, "$1")];
	return typeof envValue === "string" && envValue.trim() ? envValue.trim() : trimmed;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try { return await fetch(url, { ...init, signal: controller.signal }); } finally { clearTimeout(timer); }
}

async function bestEffortFetchOpenAiModelIds(baseUrl: string, apiKey: string, authHeader: boolean): Promise<string[] | undefined> {
	try {
		const res = await fetchWithTimeout(`${baseUrl}/models`, { method: "GET", headers: authHeader ? { Authorization: `Bearer ${apiKey}` } : undefined }, 5000);
		if (!res.ok) return undefined;
		const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
		return Array.isArray(json?.data) ? json.data.map((e) => (typeof e?.id === "string" ? e.id : undefined)).filter((id): id is string => Boolean(id)) : undefined;
	} catch { return undefined; }
}

async function promptModelIds(detected: string[] | undefined, detectedLabel: string, fallback: string, preferSonnet: boolean, emptyHint?: string): Promise<string[] | undefined> {
	let defaultId = fallback;
	if (detected && detected.length > 0) {
		printInfo(`${detectedLabel}: ${detected.slice(0, 10).join(", ")}${detected.length > 10 ? ", ..." : ""}`);
		defaultId = preferSonnet && detected.includes("sonnet") ? "sonnet" : detected[0]!;
	} else if (emptyHint) printInfo(emptyHint);
	const modelIds = normalizeModelIds(await promptText("Model id(s) (comma-separated)", defaultId));
	if (modelIds.length === 0) { printWarning("At least one model id is required."); return undefined; }
	return modelIds;
}

export async function promptCustomProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("Custom Provider");
	const providerId = normalizeProviderId(await promptText("Provider id (e.g. my-proxy)", "custom"));
	if (!providerId || providerId === "__custom__") { printWarning("Invalid provider id."); return undefined; }
	const apis: CustomProviderSetup["api"][] = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];
	const apiIdx = await promptChoice("API mode:", [
		"openai-completions — OpenAI Chat Completions compatible (e.g. /v1/chat/completions)",
		"openai-responses — OpenAI Responses compatible (e.g. /v1/responses)",
		"anthropic-messages — Anthropic Messages compatible (e.g. /v1/messages)",
		"google-generative-ai — Google Generative AI compatible (generativelanguage.googleapis.com)",
		"Cancel",
	], 0);
	if (apiIdx >= apis.length) return undefined;
	const api = apis[apiIdx]!;
	const isOpenAi = api === "openai-completions" || api === "openai-responses";
	const { baseUrl, note } = normalizeCustomProviderBaseUrl(
		api,
		await promptText(
			isOpenAi ? "Base URL (include /v1 for OpenAI-compatible endpoints)" : api === "anthropic-messages" ? "Base URL (no trailing /, no /v1)" : "Base URL (no trailing /)",
			isOpenAi ? "http://localhost:11434/v1" : api === "anthropic-messages" ? "https://api.anthropic.com" : "https://generativelanguage.googleapis.com",
		),
	);
	if (!baseUrl) { printWarning("Base URL is required."); return undefined; }
	if (note) printInfo(note);

	let authHeader = false;
	if (isOpenAi || api === "anthropic-messages") {
		const sel = await promptChoice(
			isOpenAi ? "Send Authorization header?" : "Also send Authorization header?",
			isOpenAi
				? ["Yes (send Authorization: Bearer <apiKey>)", "No (common for local Ollama/vLLM/LM Studio)", "Cancel"]
				: ["Yes (also send Authorization: Bearer <apiKey>)", "No (standard Anthropic uses x-api-key only)", "Cancel"],
			(isOpenAi ? !isLocalBaseUrl(baseUrl) : isLocalBaseUrl(baseUrl)) ? 0 : 1,
		);
		if (sel >= 2) return undefined;
		authHeader = sel === 0;
	}

	printInfo("API key value supports:\n  - literal secret (stored in models.json)\n  - env var name such as MY_API_KEY or $MY_API_KEY (resolved at runtime)\n  - !command (executes and uses stdout)");
	const rawKey = (await promptText("API key / resolver", "")).trim();
	const apiKeyConfig = apiKeyReference(rawKey) || "local";
	if (!rawKey) printInfo("Using placeholder apiKey value (required by Pi for custom providers).");
	const resolvedKey = isOpenAi ? await resolveApiKeyConfig(apiKeyConfig) : undefined;
	const modelIds = await promptModelIds(resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, authHeader) : undefined, "Detected models", "my-model", true);
	return modelIds ? { providerId, modelIds, baseUrl, api, apiKeyConfig, authHeader } : undefined;
}

export async function promptLmStudioProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LM Studio");
	printInfo("Start the LM Studio local server first, then load a model.");
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", await promptText("Base URL", "http://localhost:1234/v1"));
	if (!baseUrl) { printWarning("Base URL is required."); return undefined; }
	const modelIds = await promptModelIds(await bestEffortFetchOpenAiModelIds(baseUrl, "lm-studio", false), "Detected LM Studio models", "local-model", false, "No models detected from /models. Enter the exact model id shown in LM Studio.");
	return modelIds ? { providerId: "lm-studio", modelIds, baseUrl, api: "openai-completions", apiKeyConfig: "lm-studio", authHeader: false } : undefined;
}

export async function promptLiteLlmProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LiteLLM Proxy");
	printInfo("Start the LiteLLM proxy first. Feynman uses the OpenAI-compatible chat-completions API.");
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", await promptText("Base URL", "http://localhost:4000/v1"));
	if (!baseUrl) { printWarning("Base URL is required."); return undefined; }
	const sel = await promptChoice("Is the proxy protected by a master key?", ["Yes (use LITELLM_MASTER_KEY and send Authorization: Bearer <key>)", "No (proxy runs without authentication)", "Cancel"], 0);
	if (sel >= 2) return undefined;
	const hasKey = sel === 0;
	const apiKeyConfig = hasKey ? "$LITELLM_MASTER_KEY" : "local";
	if (hasKey) printInfo("Set LITELLM_MASTER_KEY in your shell or .env before using Feynman.");
	const resolvedKey = hasKey ? await resolveApiKeyConfig(apiKeyConfig) : apiKeyConfig;
	const modelIds = await promptModelIds(resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, hasKey) : undefined, "Detected LiteLLM models", "your-litellm-model", false, "No models detected from /models. Enter the model id(s) from your LiteLLM config.");
	return modelIds ? { providerId: "litellm", modelIds, baseUrl, api: "openai-completions", apiKeyConfig, authHeader: hasKey } : undefined;
}

export async function verifyCustomProvider(setup: CustomProviderSetup, authPath: string): Promise<void> {
	const runtime = await createModelRuntime(authPath);
	const modelsError = runtime.getError();
	if (modelsError) { printWarning("Verification: models.json failed to load."); for (const line of modelsError.split("\n")) printInfo(`  ${line}`); return; }
	if (!setup.modelIds.some((id) => runtime.getModels(setup.providerId).some((m) => m.id === id))) return printWarning("Verification: model registry does not contain the configured provider/model ids.");
	const available = await runtime.getAvailable(setup.providerId);
	if (!setup.modelIds.some((id) => available.some((m) => m.id === id))) return printWarning("Verification: provider is not considered authenticated/available.");
	const apiKey = (await runtime.getAuth(setup.providerId).catch(() => undefined))?.auth.apiKey;
	if (!apiKey) return printWarning("Verification: API key could not be resolved (check env var name / !command).");

	const probe =
		setup.api === "openai-completions" || setup.api === "openai-responses"
			? { url: `${setup.baseUrl}/models`, headers: setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : undefined, checkOpenAiModels: true }
			: setup.api === "anthropic-messages"
				? { url: `${setup.baseUrl}/v1/models?limit=1`, headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", ...(setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : {}) }, anthropicHints: true }
				: setup.api === "google-generative-ai"
					? { url: `${setup.baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}`, headers: undefined }
					: undefined;
	if (!probe) return printInfo("Verification: skipped network probe for this API mode.");
	try {
		const res = await fetchWithTimeout(probe.url, { method: "GET", headers: probe.headers }, 8000);
		if (!res.ok) {
			printWarning(`Verification: ${probe.url} returned ${res.status} ${res.statusText}`);
			if (probe.anthropicHints) {
				if (res.status === 404) printInfo("  Tip: For Anthropic mode, use a base URL without /v1 (e.g. https://api.anthropic.com).");
				if ((res.status === 401 || res.status === 403) && !setup.authHeader) printInfo("  Tip: Some proxies require `Authorization: Bearer <apiKey>` even in Anthropic mode.");
			}
			return;
		}
		if (probe.checkOpenAiModels) {
			const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
			const ids = Array.isArray(json?.data) ? json.data.map((e) => (typeof e?.id === "string" ? e.id : undefined)).filter((id): id is string => Boolean(id)) : [];
			const missing = ids.length > 0 ? setup.modelIds.filter((id) => !ids.includes(id)) : [];
			if (missing.length > 0) return printWarning(`Verification: /models does not list configured model id(s): ${missing.join(", ")}`);
		}
		printSuccess("Verification: endpoint reachable and authorized.");
	} catch (error) {
		printWarning(`Verification: failed to reach ${probe.url}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
