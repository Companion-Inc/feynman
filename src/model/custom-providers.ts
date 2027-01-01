import { exec as execCallback } from "node:child_process";
import { promisify } from "node:util";

import { t } from "../../metadata/i18n.mjs";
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
		? { baseUrl: normalized.replace(/\/v1$/i, ""), note: t("Stripped trailing /v1 for Anthropic mode.", "Sufixo /v1 removido para o modo Anthropic.") }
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
	const modelIds = normalizeModelIds(await promptText(t("Model id(s) (comma-separated)", "IDs dos modelos (separados por vírgulas)"), defaultId));
	if (modelIds.length === 0) { printWarning(t("At least one model id is required.", "Informe pelo menos um ID de modelo.")); return undefined; }
	return modelIds;
}

export async function promptCustomProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection(t("Custom Provider", "Provedor personalizado"));
	const providerId = normalizeProviderId(await promptText(t("Provider id (e.g. my-proxy)", "ID do provedor (ex.: my-proxy)"), "custom"));
	if (!providerId || providerId === "__custom__") { printWarning(t("Invalid provider id.", "ID do provedor inválido.")); return undefined; }
	const apis: CustomProviderSetup["api"][] = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];
	const apiIdx = await promptChoice(t("API mode:", "Modo da API:"), [
		t("openai-completions — OpenAI Chat Completions compatible (e.g. /v1/chat/completions)", "openai-completions — compatível com OpenAI Chat Completions (ex.: /v1/chat/completions)"),
		t("openai-responses — OpenAI Responses compatible (e.g. /v1/responses)", "openai-responses — compatível com OpenAI Responses (ex.: /v1/responses)"),
		t("anthropic-messages — Anthropic Messages compatible (e.g. /v1/messages)", "anthropic-messages — compatível com Anthropic Messages (ex.: /v1/messages)"),
		t("google-generative-ai — Google Generative AI compatible (generativelanguage.googleapis.com)", "google-generative-ai — compatível com Google Generative AI (generativelanguage.googleapis.com)"),
		t("Cancel", "Cancelar"),
	], 0);
	if (apiIdx >= apis.length) return undefined;
	const api = apis[apiIdx]!;
	const isOpenAi = api === "openai-completions" || api === "openai-responses";
	const { baseUrl, note } = normalizeCustomProviderBaseUrl(
		api,
		await promptText(
			isOpenAi
				? t("Base URL (include /v1 for OpenAI-compatible endpoints)", "URL base (inclua /v1 para APIs compatíveis com OpenAI)")
				: api === "anthropic-messages"
					? t("Base URL (no trailing /, no /v1)", "URL base (sem / ou /v1 no fim)")
					: t("Base URL (no trailing /)", "URL base (sem / no fim)"),
			isOpenAi ? "http://localhost:11434/v1" : api === "anthropic-messages" ? "https://api.anthropic.com" : "https://generativelanguage.googleapis.com",
		),
	);
	if (!baseUrl) { printWarning(t("Base URL is required.", "A URL base é obrigatória.")); return undefined; }
	if (note) printInfo(note);

	let authHeader = false;
	if (isOpenAi || api === "anthropic-messages") {
		const sel = await promptChoice(
			isOpenAi ? t("Send Authorization header?", "Enviar o cabeçalho Authorization?") : t("Also send Authorization header?", "Enviar também o cabeçalho Authorization?"),
			isOpenAi
				? [t("Yes (send Authorization: Bearer <apiKey>)", "Sim (enviar Authorization: Bearer <chave>)"), t("No (common for local Ollama/vLLM/LM Studio)", "Não (comum no Ollama/vLLM/LM Studio local)"), t("Cancel", "Cancelar")]
				: [t("Yes (also send Authorization: Bearer <apiKey>)", "Sim (enviar também Authorization: Bearer <chave>)"), t("No (standard Anthropic uses x-api-key only)", "Não (a Anthropic usa apenas x-api-key)"), t("Cancel", "Cancelar")],
			(isOpenAi ? !isLocalBaseUrl(baseUrl) : isLocalBaseUrl(baseUrl)) ? 0 : 1,
		);
		if (sel >= 2) return undefined;
		authHeader = sel === 0;
	}

	printInfo(t(
		"API key value supports:\n  - literal secret (stored in models.json)\n  - env var name such as MY_API_KEY or $MY_API_KEY (resolved at runtime)\n  - !command (executes and uses stdout)",
		"Formatos aceitos para a chave de API:\n  - chave em texto simples (salva em models.json)\n  - variável de ambiente, como MY_API_KEY ou $MY_API_KEY (lida em execução)\n  - !comando (usa a saída padrão do comando)",
	));
	const rawKey = (await promptText(t("API key / resolver", "Chave de API, variável ou comando"), "")).trim();
	const apiKeyConfig = apiKeyReference(rawKey) || "local";
	if (!rawKey) printInfo(t("Using placeholder apiKey value (required by Pi for custom providers).", "Usando valor provisório para apiKey (obrigatório no Pi para provedores personalizados)."));
	const resolvedKey = isOpenAi ? await resolveApiKeyConfig(apiKeyConfig) : undefined;
	const modelIds = await promptModelIds(resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, authHeader) : undefined, t("Detected models", "Modelos detectados"), "my-model", true);
	return modelIds ? { providerId, modelIds, baseUrl, api, apiKeyConfig, authHeader } : undefined;
}

export async function promptLmStudioProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LM Studio");
	printInfo(t("Start the LM Studio local server first, then load a model.", "Inicie o servidor local do LM Studio e carregue um modelo."));
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", await promptText(t("Base URL", "URL base"), "http://localhost:1234/v1"));
	if (!baseUrl) { printWarning(t("Base URL is required.", "A URL base é obrigatória.")); return undefined; }
	const modelIds = await promptModelIds(await bestEffortFetchOpenAiModelIds(baseUrl, "lm-studio", false), t("Detected LM Studio models", "Modelos detectados no LM Studio"), "local-model", false, t("No models detected from /models. Enter the exact model id shown in LM Studio.", "Nenhum modelo detectado em /models. Informe o ID exato exibido no LM Studio."));
	return modelIds ? { providerId: "lm-studio", modelIds, baseUrl, api: "openai-completions", apiKeyConfig: "lm-studio", authHeader: false } : undefined;
}

export async function promptLiteLlmProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LiteLLM Proxy");
	printInfo(t("Start the LiteLLM proxy first. Feynman uses the OpenAI-compatible chat-completions API.", "Inicie o proxy do LiteLLM primeiro. O Feynman usa a API chat-completions compatível com OpenAI."));
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", await promptText(t("Base URL", "URL base"), "http://localhost:4000/v1"));
	if (!baseUrl) { printWarning(t("Base URL is required.", "A URL base é obrigatória.")); return undefined; }
	const sel = await promptChoice(t("Is the proxy protected by a master key?", "O proxy é protegido por uma chave mestra?"), [t("Yes (use LITELLM_MASTER_KEY and send Authorization: Bearer <key>)", "Sim (usar LITELLM_MASTER_KEY e enviar Authorization: Bearer <chave>)"), t("No (proxy runs without authentication)", "Não (proxy sem autenticação)"), t("Cancel", "Cancelar")], 0);
	if (sel >= 2) return undefined;
	const hasKey = sel === 0;
	const apiKeyConfig = hasKey ? "$LITELLM_MASTER_KEY" : "local";
	if (hasKey) printInfo(t("Set LITELLM_MASTER_KEY in your shell or .env before using Feynman.", "Defina LITELLM_MASTER_KEY no terminal ou no .env antes de usar o Feynman."));
	const resolvedKey = hasKey ? await resolveApiKeyConfig(apiKeyConfig) : apiKeyConfig;
	const modelIds = await promptModelIds(resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, hasKey) : undefined, t("Detected LiteLLM models", "Modelos detectados no LiteLLM"), "your-litellm-model", false, t("No models detected from /models. Enter the model id(s) from your LiteLLM config.", "Nenhum modelo detectado em /models. Informe os IDs do LiteLLM."));
	return modelIds ? { providerId: "litellm", modelIds, baseUrl, api: "openai-completions", apiKeyConfig, authHeader: hasKey } : undefined;
}

export async function verifyCustomProvider(setup: CustomProviderSetup, authPath: string): Promise<void> {
	const runtime = await createModelRuntime(authPath);
	const modelsError = runtime.getError();
	if (modelsError) { printWarning(t("Verification: models.json failed to load.", "Verificação: falha ao carregar models.json.")); for (const line of modelsError.split("\n")) printInfo(`  ${line}`); return; }
	if (!setup.modelIds.some((id) => runtime.getModels(setup.providerId).some((m) => m.id === id))) return printWarning(t("Verification: model registry does not contain the configured provider/model ids.", "Verificação: os IDs configurados não constam no registro de modelos."));
	const available = await runtime.getAvailable(setup.providerId);
	if (!setup.modelIds.some((id) => available.some((m) => m.id === id))) return printWarning(t("Verification: provider is not considered authenticated/available.", "Verificação: provedor sem autenticação ou indisponível."));
	const apiKey = (await runtime.getAuth(setup.providerId).catch(() => undefined))?.auth.apiKey;
	if (!apiKey) return printWarning(t("Verification: API key could not be resolved (check env var name / !command).", "Verificação: não foi possível obter a chave de API (confira a variável ou !comando)."));

	const probe =
		setup.api === "openai-completions" || setup.api === "openai-responses"
			? { url: `${setup.baseUrl}/models`, headers: setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : undefined, checkOpenAiModels: true }
			: setup.api === "anthropic-messages"
				? { url: `${setup.baseUrl}/v1/models?limit=1`, headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", ...(setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : {}) }, anthropicHints: true }
				: setup.api === "google-generative-ai"
					? { url: `${setup.baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}`, headers: undefined }
					: undefined;
	if (!probe) return printInfo(t("Verification: skipped network probe for this API mode.", "Verificação: teste de rede ignorado para este modo de API."));
	try {
		const res = await fetchWithTimeout(probe.url, { method: "GET", headers: probe.headers }, 8000);
		if (!res.ok) {
			printWarning(t(`Verification: ${probe.url} returned ${res.status} ${res.statusText}`, `Verificação: ${probe.url} retornou ${res.status} ${res.statusText}`));
			if (probe.anthropicHints) {
				if (res.status === 404) printInfo(t("  Tip: For Anthropic mode, use a base URL without /v1 (e.g. https://api.anthropic.com).", "  Dica: no modo Anthropic, use a URL base sem /v1 (ex.: https://api.anthropic.com)."));
				if ((res.status === 401 || res.status === 403) && !setup.authHeader) printInfo(t("  Tip: Some proxies require `Authorization: Bearer <apiKey>` even in Anthropic mode.", "  Dica: alguns proxies exigem `Authorization: Bearer <chave>` mesmo no modo Anthropic."));
			}
			return;
		}
		if (probe.checkOpenAiModels) {
			const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
			const ids = Array.isArray(json?.data) ? json.data.map((e) => (typeof e?.id === "string" ? e.id : undefined)).filter((id): id is string => Boolean(id)) : [];
			const missing = ids.length > 0 ? setup.modelIds.filter((id) => !ids.includes(id)) : [];
			if (missing.length > 0) return printWarning(t(`Verification: /models does not list configured model id(s): ${missing.join(", ")}`, `Verificação: /models não lista os modelos configurados: ${missing.join(", ")}`));
		}
		printSuccess(t("Verification: endpoint reachable and authorized.", "Verificação: conexão estabelecida e acesso autorizado."));
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		printWarning(t(`Verification: failed to reach ${probe.url}: ${detail}`, `Verificação: falha ao acessar ${probe.url}: ${detail}`));
	}
}
