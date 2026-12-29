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
		? { baseUrl: normalized.replace(/\/v1$/i, ""), note: "Sufixo /v1 removido para o modo Anthropic." }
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
	const modelIds = normalizeModelIds(await promptText("IDs dos modelos (separados por vírgulas)", defaultId));
	if (modelIds.length === 0) { printWarning("Informe pelo menos um ID de modelo."); return undefined; }
	return modelIds;
}

export async function promptCustomProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("Provedor personalizado");
	const providerId = normalizeProviderId(await promptText("ID do provedor (por exemplo, my-proxy)", "custom"));
	if (!providerId || providerId === "__custom__") { printWarning("ID do provedor inválido."); return undefined; }
	const apis: CustomProviderSetup["api"][] = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];
	const apiIdx = await promptChoice("Modo da API:", [
		"openai-completions — compatível com OpenAI Chat Completions (por exemplo, /v1/chat/completions)",
		"openai-responses — compatível com OpenAI Responses (por exemplo, /v1/responses)",
		"anthropic-messages — compatível com Anthropic Messages (por exemplo, /v1/messages)",
		"google-generative-ai — compatível com Google Generative AI (generativelanguage.googleapis.com)",
		"Cancelar",
	], 0);
	if (apiIdx >= apis.length) return undefined;
	const api = apis[apiIdx]!;
	const isOpenAi = api === "openai-completions" || api === "openai-responses";
	const { baseUrl, note } = normalizeCustomProviderBaseUrl(
		api,
		await promptText(
			isOpenAi ? "URL base (inclua /v1 para APIs compatíveis com a OpenAI)" : api === "anthropic-messages" ? "URL base (sem / ou /v1 no fim)" : "URL base (sem / no fim)",
			isOpenAi ? "http://localhost:11434/v1" : api === "anthropic-messages" ? "https://api.anthropic.com" : "https://generativelanguage.googleapis.com",
		),
	);
	if (!baseUrl) { printWarning("A URL base é obrigatória."); return undefined; }
	if (note) printInfo(note);

	let authHeader = false;
	if (isOpenAi || api === "anthropic-messages") {
		const sel = await promptChoice(
			isOpenAi ? "Enviar o cabeçalho Authorization?" : "Enviar também o cabeçalho Authorization?",
			isOpenAi
				? ["Sim (enviar Authorization: Bearer <chave-de-api>)", "Não (comum em instalações locais do Ollama, vLLM ou LM Studio)", "Cancelar"]
				: ["Sim (enviar também Authorization: Bearer <chave-de-api>)", "Não (a Anthropic usa apenas x-api-key por padrão)", "Cancelar"],
			(isOpenAi ? !isLocalBaseUrl(baseUrl) : isLocalBaseUrl(baseUrl)) ? 0 : 1,
		);
		if (sel >= 2) return undefined;
		authHeader = sel === 0;
	}

	printInfo("Formatos aceitos para a chave de API:\n  - chave em texto simples (salva em models.json)\n  - nome de variável de ambiente, como MY_API_KEY ou $MY_API_KEY (lida em tempo de execução)\n  - !comando (usa a saída padrão do comando)");
	const rawKey = (await promptText("Chave de API, variável ou comando", "")).trim();
	const apiKeyConfig = apiKeyReference(rawKey) || "local";
	if (!rawKey) printInfo("Usando um valor provisório para apiKey (obrigatório no Pi para provedores personalizados).");
	const resolvedKey = isOpenAi ? await resolveApiKeyConfig(apiKeyConfig) : undefined;
	const modelIds = await promptModelIds(resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, authHeader) : undefined, "Modelos detectados", "my-model", true);
	return modelIds ? { providerId, modelIds, baseUrl, api, apiKeyConfig, authHeader } : undefined;
}

export async function promptLmStudioProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LM Studio");
	printInfo("Inicie o servidor local do LM Studio e carregue um modelo.");
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", await promptText("URL base", "http://localhost:1234/v1"));
	if (!baseUrl) { printWarning("A URL base é obrigatória."); return undefined; }
	const modelIds = await promptModelIds(await bestEffortFetchOpenAiModelIds(baseUrl, "lm-studio", false), "Modelos detectados no LM Studio", "local-model", false, "Nenhum modelo detectado em /models. Informe o ID exato do modelo exibido no LM Studio.");
	return modelIds ? { providerId: "lm-studio", modelIds, baseUrl, api: "openai-completions", apiKeyConfig: "lm-studio", authHeader: false } : undefined;
}

export async function promptLiteLlmProviderSetup(): Promise<CustomProviderSetup | undefined> {
	printSection("LiteLLM Proxy");
	printInfo("Inicie o proxy do LiteLLM primeiro. O Feynman usa a API chat-completions compatível com a OpenAI.");
	const { baseUrl } = normalizeCustomProviderBaseUrl("openai-completions", await promptText("URL base", "http://localhost:4000/v1"));
	if (!baseUrl) { printWarning("A URL base é obrigatória."); return undefined; }
	const sel = await promptChoice("O proxy é protegido por uma chave mestra?", ["Sim (usar LITELLM_MASTER_KEY e enviar Authorization: Bearer <chave>)", "Não (o proxy funciona sem autenticação)", "Cancelar"], 0);
	if (sel >= 2) return undefined;
	const hasKey = sel === 0;
	const apiKeyConfig = hasKey ? "$LITELLM_MASTER_KEY" : "local";
	if (hasKey) printInfo("Defina LITELLM_MASTER_KEY no terminal ou no arquivo .env antes de usar o Feynman.");
	const resolvedKey = hasKey ? await resolveApiKeyConfig(apiKeyConfig) : apiKeyConfig;
	const modelIds = await promptModelIds(resolvedKey ? await bestEffortFetchOpenAiModelIds(baseUrl, resolvedKey, hasKey) : undefined, "Modelos detectados no LiteLLM", "your-litellm-model", false, "Nenhum modelo detectado em /models. Informe os IDs dos modelos da configuração do LiteLLM.");
	return modelIds ? { providerId: "litellm", modelIds, baseUrl, api: "openai-completions", apiKeyConfig, authHeader: hasKey } : undefined;
}

export async function verifyCustomProvider(setup: CustomProviderSetup, authPath: string): Promise<void> {
	const runtime = await createModelRuntime(authPath);
	const modelsError = runtime.getError();
	if (modelsError) { printWarning("Verificação: falha ao carregar models.json."); for (const line of modelsError.split("\n")) printInfo(`  ${line}`); return; }
	if (!setup.modelIds.some((id) => runtime.getModels(setup.providerId).some((m) => m.id === id))) return printWarning("Verificação: os IDs configurados de provedor e modelo não constam no registro de modelos.");
	const available = await runtime.getAvailable(setup.providerId);
	if (!setup.modelIds.some((id) => available.some((m) => m.id === id))) return printWarning("Verificação: provedor sem autenticação ou indisponível.");
	const apiKey = (await runtime.getAuth(setup.providerId).catch(() => undefined))?.auth.apiKey;
	if (!apiKey) return printWarning("Verificação: não foi possível obter a chave de API. Confira o nome da variável de ambiente ou o !comando.");

	const probe =
		setup.api === "openai-completions" || setup.api === "openai-responses"
			? { url: `${setup.baseUrl}/models`, headers: setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : undefined, checkOpenAiModels: true }
			: setup.api === "anthropic-messages"
				? { url: `${setup.baseUrl}/v1/models?limit=1`, headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", ...(setup.authHeader ? { Authorization: `Bearer ${apiKey}` } : {}) }, anthropicHints: true }
				: setup.api === "google-generative-ai"
					? { url: `${setup.baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}`, headers: undefined }
					: undefined;
	if (!probe) return printInfo("Verificação: teste de rede ignorado para este modo de API.");
	try {
		const res = await fetchWithTimeout(probe.url, { method: "GET", headers: probe.headers }, 8000);
		if (!res.ok) {
			printWarning(`Verificação: ${probe.url} retornou ${res.status} ${res.statusText}`);
			if (probe.anthropicHints) {
				if (res.status === 404) printInfo("  No modo Anthropic, use uma URL base sem /v1 (por exemplo, https://api.anthropic.com).");
				if ((res.status === 401 || res.status === 403) && !setup.authHeader) printInfo("  Alguns proxies exigem `Authorization: Bearer <chave-de-api>` mesmo no modo Anthropic.");
			}
			return;
		}
		if (probe.checkOpenAiModels) {
			const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
			const ids = Array.isArray(json?.data) ? json.data.map((e) => (typeof e?.id === "string" ? e.id : undefined)).filter((id): id is string => Boolean(id)) : [];
			const missing = ids.length > 0 ? setup.modelIds.filter((id) => !ids.includes(id)) : [];
			if (missing.length > 0) return printWarning(`Verificação: /models não lista os seguintes IDs de modelos configurados: ${missing.join(", ")}`);
		}
		printSuccess("Verificação: conexão estabelecida e acesso autorizado.");
	} catch (error) {
		printWarning(`Verificação: falha ao acessar ${probe.url}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
