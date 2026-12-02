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
	/**
	 * If true, add `Authorization: Bearer <apiKey>` to requests in addition to
	 * whatever the API mode uses (useful for proxies that implement /v1/messages
	 * but expect Bearer auth instead of x-api-key).
	 */
	authHeader: boolean;
};

export function normalizeProviderId(value: string): string {
	return value.trim().toLowerCase().replace(/\s+/g, "-");
}

function normalizeModelIds(value: string): string[] {
	const items = value
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
	return Array.from(new Set(items));
}

function normalizeBaseUrl(value: string): string {
	return value.trim().replace(/\/+$/, "");
}

function normalizeCustomProviderBaseUrl(
	api: CustomProviderSetup["api"],
	baseUrl: string,
): { baseUrl: string; note?: string } {
	const normalized = normalizeBaseUrl(baseUrl);
	if (!normalized) {
		return { baseUrl: normalized };
	}

	// Pi expects Anthropic baseUrl without `/v1` (it appends `/v1/messages` internally).
	if (api === "anthropic-messages" && /\/v1$/i.test(normalized)) {
		return { baseUrl: normalized.replace(/\/v1$/i, ""), note: "Stripped trailing /v1 for Anthropic mode." };
	}

	return { baseUrl: normalized };
}

export function isLocalBaseUrl(baseUrl: string): boolean {
	return /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(baseUrl);
}

async function resolveApiKeyConfig(apiKeyConfig: string): Promise<string | undefined> {
	const trimmed = apiKeyConfig.trim();
	if (!trimmed) return undefined;

	if (trimmed.startsWith("!")) {
		const command = trimmed.slice(1).trim();
		if (!command) return undefined;
		const shell = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : process.env.SHELL || "/bin/sh";
		try {
			const { stdout } = await exec(command, { shell, maxBuffer: 1024 * 1024 });
			const value = stdout.trim();
			return value || undefined;
		} catch {
			return undefined;
		}
	}

	const envValue = process.env[trimmed.replace(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/, "$1")];
	if (typeof envValue === "string" && envValue.trim()) {
		return envValue.trim();
	}

	// Fall back to literal value.
	return trimmed;
}

async function bestEffortFetchOpenAiModelIds(
	baseUrl: string,
	apiKey: string,
	authHeader: boolean,
): Promise<string[] | undefined> {
	const url = `${baseUrl}/models`;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 5000);
	try {
		const response = await fetch(url, {
			method: "GET",
			headers: authHeader ? { Authorization: `Bearer ${apiKey}` } : undefined,
			signal: controller.signal,
		});
		if (!response.ok) {
			return undefined;
		}
		const json = (await response.json()) as any;
		if (!Array.isArray(json?.data)) return undefined;
		return json.data
			.map((entry: any) => (typeof entry?.id === "string" ? entry.id : undefined))
			.filter(Boolean);
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}

export async function promptCustomProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("Custom Provider");
	const providerIdInput = await promptText("Provider id (e.g. my-proxy)", "custom");
	const providerId = normalizeProviderId(providerIdInput);
	if (!providerId || providerId === "__custom__") {
		printWarning("Invalid provider id.");
		return undefined;
	}

	const apiChoices = [
		"openai-completions — OpenAI Chat Completions compatible (e.g. /v1/chat/completions)",
		"openai-responses — OpenAI Responses compatible (e.g. /v1/responses)",
		"anthropic-messages — Anthropic Messages compatible (e.g. /v1/messages)",
		"google-generative-ai — Google Generative AI compatible (generativelanguage.googleapis.com)",
		"Cancel",
	];
	const apiSelection = await promptChoice("API mode:", apiChoices, 0);
	if (apiSelection >= 4) {
		return undefined;
	}
	const api = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"][apiSelection] as CustomProviderSetup["api"];

	const baseUrlDefault = ((): string => {
		if (api === "openai-completions" || api === "openai-responses") return "http://localhost:11434/v1";
		if (api === "anthropic-messages") return "https://api.anthropic.com";
		if (api === "google-generative-ai") return "https://generativelanguage.googleapis.com";
		return "http://localhost:11434/v1";
	})();
	const baseUrlPrompt =
		api === "openai-completions" || api === "openai-responses"
			? "Base URL (include /v1 for OpenAI-compatible endpoints)"
			: api === "anthropic-messages"
				? "Base URL (no trailing /, no /v1)"
				: "Base URL (no trailing /)";
	const baseUrlRaw = await promptText(baseUrlPrompt, baseUrlDefault);
	const { baseUrl, note: baseUrlNote } = normalizeCustomProviderBaseUrl(api, baseUrlRaw);
	if (!baseUrl) {
		printWarning("Base URL is required.");
		return undefined;
	}
	if (baseUrlNote) {
		printInfo(baseUrlNote);
	}

	let authHeader = false;
	if (api === "openai-completions" || api === "openai-responses") {
		const defaultAuthHeader = !isLocalBaseUrl(baseUrl);
		const authHeaderChoices = [
			"Yes (send Authorization: Bearer <apiKey>)",
			"No (common for local Ollama/vLLM/LM Studio)",
			"Cancel",
		];
		const authHeaderSelection = await promptChoice(
			"Send Authorization header?",
			authHeaderChoices,
			defaultAuthHeader ? 0 : 1,
		);
		if (authHeaderSelection >= 2) {
			return undefined;
		}
		authHeader = authHeaderSelection === 0;
	}
	if (api === "anthropic-messages") {
		const defaultAuthHeader = isLocalBaseUrl(baseUrl);
		const authHeaderChoices = [
			"Yes (also send Authorization: Bearer <apiKey>)",
			"No (standard Anthropic uses x-api-key only)",
			"Cancel",
		];
		const authHeaderSelection = await promptChoice(
			"Also send Authorization header?",
			authHeaderChoices,
			defaultAuthHeader ? 0 : 1,
		);
		if (authHeaderSelection >= 2) {
			return undefined;
		}
		authHeader = authHeaderSelection === 0;
	}

	printInfo("API key value supports:");
	printInfo("  - literal secret (stored in models.json)");
	printInfo("  - env var name such as MY_API_KEY or $MY_API_KEY (resolved at runtime)");
	printInfo("  - !command (executes and uses stdout)");
	const apiKeyConfigRaw = (await promptText("API key / resolver", "")).trim();
	const apiKeyConfig = apiKeyReference(apiKeyConfigRaw) || "local";
	if (!apiKeyConfigRaw) {
		printInfo("Using placeholder apiKey value (required by Pi for custom providers).");
	}

	let modelIdsDefault = "my-model";
	if (api === "openai-completions" || api === "openai-responses") {
		// Best-effort: hit /models so users can pick correct ids (especially for proxies).
		const resolvedKey = await resolveApiKeyConfig(apiKeyConfig);
		const modelIds = resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, authHeader) : undefined;
		if (modelIds && modelIds.length > 0) {
			const sample = modelIds.slice(0, 10).join(", ");
			printInfo(`Detected models: ${sample}${modelIds.length > 10 ? ", ..." : ""}`);
			modelIdsDefault = modelIds.includes("sonnet") ? "sonnet" : modelIds[0]!;
		}
	}

	const modelIdsRaw = await promptText("Model id(s) (comma-separated)", modelIdsDefault);
	const modelIds = normalizeModelIds(modelIdsRaw);
	if (modelIds.length === 0) {
		printWarning("At least one model id is required.");
		return undefined;
	}

	return { providerId, modelIds, baseUrl, api, apiKeyConfig, authHeader };
}

export async function promptLmStudioProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LM Studio");
	printInfo("Start the LM Studio local server first, then load a model.");

	const baseUrlRaw = await promptText("Base URL", "http://localhost:1234/v1");
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", baseUrlRaw);
	if (!baseUrl) {
		printWarning("Base URL is required.");
		return undefined;
	}

	const detectedModelIds = await bestEffortFetchOpenAiModelIds(baseUrl, "lm-studio", false);
	let modelIdsDefault = "local-model";
	if (detectedModelIds && detectedModelIds.length > 0) {
		const sample = detectedModelIds.slice(0, 10).join(", ");
		printInfo(`Detected LM Studio models: ${sample}${detectedModelIds.length > 10 ? ", ..." : ""}`);
		modelIdsDefault = detectedModelIds[0]!;
	} else {
		printInfo("No models detected from /models. Enter the exact model id shown in LM Studio.");
	}

	const modelIdsRaw = await promptText("Model id(s) (comma-separated)", modelIdsDefault);
	const modelIds = normalizeModelIds(modelIdsRaw);
	if (modelIds.length === 0) {
		printWarning("At least one model id is required.");
		return undefined;
	}

	return {
		providerId: "lm-studio",
		modelIds,
		baseUrl,
		api: "openai-completions",
		apiKeyConfig: "lm-studio",
		authHeader: false,
	};
}

export async function promptLiteLlmProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LiteLLM Proxy");
	printInfo("Start the LiteLLM proxy first. Feynman uses the OpenAI-compatible chat-completions API.");

	const baseUrlRaw = await promptText("Base URL", "http://localhost:4000/v1");
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", baseUrlRaw);
	if (!baseUrl) {
		printWarning("Base URL is required.");
		return undefined;
	}

	const keyChoices = [
		"Yes (use LITELLM_MASTER_KEY and send Authorization: Bearer <key>)",
		"No (proxy runs without authentication)",
		"Cancel",
	];
	const keySelection = await promptChoice("Is the proxy protected by a master key?", keyChoices, 0);
	if (keySelection >= 2) {
		return undefined;
	}

	const hasKey = keySelection === 0;
	const apiKeyConfig = hasKey ? "$LITELLM_MASTER_KEY" : "local";
	const authHeader = hasKey;
	if (hasKey) {
		printInfo("Set LITELLM_MASTER_KEY in your shell or .env before using Feynman.");
	}

	const resolvedKey = hasKey ? await resolveApiKeyConfig(apiKeyConfig) : apiKeyConfig;
	const detectedModelIds = resolvedKey
		? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, authHeader)
		: undefined;

	let modelIdsDefault = "your-litellm-model";
	if (detectedModelIds && detectedModelIds.length > 0) {
		const sample = detectedModelIds.slice(0, 10).join(", ");
		printInfo(`Detected LiteLLM models: ${sample}${detectedModelIds.length > 10 ? ", ..." : ""}`);
		modelIdsDefault = detectedModelIds[0]!;
	} else {
		printInfo("No models detected from /models. Enter the model id(s) from your LiteLLM config.");
	}

	const modelIdsRaw = await promptText("Model id(s) (comma-separated)", modelIdsDefault);
	const modelIds = normalizeModelIds(modelIdsRaw);
	if (modelIds.length === 0) {
		printWarning("At least one model id is required.");
		return undefined;
	}

	return {
		providerId: "litellm",
		modelIds,
		baseUrl,
		api: "openai-completions",
		apiKeyConfig,
		authHeader,
	};
}

export async function verifyCustomProvider(setup: CustomProviderSetup, authPath: string): Promise<void> {
	const modelRuntime = await createModelRuntime(authPath);
	const modelsError = modelRuntime.getError();
	if (modelsError) {
		printWarning("Verification: models.json failed to load.");
		for (const line of modelsError.split("\n")) {
			printInfo(`  ${line}`);
		}
		return;
	}

	const all = modelRuntime.getModels(setup.providerId);
	const hasModel = setup.modelIds.some((id) => all.some((model) => model.id === id));
	if (!hasModel) {
		printWarning("Verification: model registry does not contain the configured provider/model ids.");
		return;
	}

	const available = await modelRuntime.getAvailable(setup.providerId);
	const hasAvailable = setup.modelIds.some((id) => available.some((model) => model.id === id));
	if (!hasAvailable) {
		printWarning("Verification: provider is not considered authenticated/available.");
		return;
	}

	const apiKey = (await modelRuntime.getAuth(setup.providerId).catch(() => undefined))?.auth.apiKey;
	if (!apiKey) {
		printWarning("Verification: API key could not be resolved (check env var name / !command).");
		return;
	}

	const timeoutMs = 8000;

	// Best-effort network check for OpenAI-compatible endpoints
	if (setup.api === "openai-completions" || setup.api === "openai-responses") {
		const url = `${setup.baseUrl}/models`;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await fetch(url, {
				method: "GET",
				headers: setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : undefined,
				signal: controller.signal,
			});
			if (!response.ok) {
				printWarning(`Verification: ${url} returned ${response.status} ${response.statusText}`);
				return;
			}
			const json = (await response.json()) as unknown;
			const modelIds = Array.isArray((json as any)?.data)
				? (json as any).data.map((entry: any) => (typeof entry?.id === "string" ? entry.id : undefined)).filter(Boolean)
				: [];
			const missing = setup.modelIds.filter((id) => modelIds.length > 0 && !modelIds.includes(id));
			if (modelIds.length > 0 && missing.length > 0) {
				printWarning(`Verification: /models does not list configured model id(s): ${missing.join(", ")}`);
				return;
			}
			printSuccess("Verification: endpoint reachable and authorized.");
		} catch (error) {
			printWarning(`Verification: failed to reach ${url}: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			clearTimeout(timer);
		}
		return;
	}

	if (setup.api === "anthropic-messages") {
		const url = `${setup.baseUrl}/v1/models?limit=1`;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const headers: Record<string, string> = {
				"x-api-key": apiKey,
				"anthropic-version": "2023-06-01",
			};
			if (setup.authHeader) {
				headers.Authorization = `Bearer ${apiKey}`;
			}
			const response = await fetch(url, {
				method: "GET",
				headers,
				signal: controller.signal,
			});
			if (!response.ok) {
				printWarning(`Verification: ${url} returned ${response.status} ${response.statusText}`);
				if (response.status === 404) {
					printInfo("  Tip: For Anthropic mode, use a base URL without /v1 (e.g. https://api.anthropic.com).");
				}
				if ((response.status === 401 || response.status === 403) && !setup.authHeader) {
					printInfo("  Tip: Some proxies require `Authorization: Bearer <apiKey>` even in Anthropic mode.");
				}
				return;
			}
			printSuccess("Verification: endpoint reachable and authorized.");
		} catch (error) {
			printWarning(`Verification: failed to reach ${url}: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			clearTimeout(timer);
		}
		return;
	}

	if (setup.api === "google-generative-ai") {
		const url = `${setup.baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}`;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await fetch(url, { method: "GET", signal: controller.signal });
			if (!response.ok) {
				printWarning(`Verification: ${url} returned ${response.status} ${response.statusText}`);
				return;
			}
			printSuccess("Verification: endpoint reachable and authorized.");
		} catch (error) {
			printWarning(`Verification: failed to reach ${url}: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			clearTimeout(timer);
		}
		return;
	}

	printInfo("Verification: skipped network probe for this API mode.");
}
