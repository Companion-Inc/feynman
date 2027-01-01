import type { AuthEvent, AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import { SettingsManager, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { dirname, join } from "node:path";

import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { flushGlobalSettingsWithRetry, openGlobalSettings } from "../pi/settings.js";
import { promptChoice, promptSecret, promptSelect, promptText, SetupCancelledError, validateApiKeyInput } from "../setup/prompts.js";
import { openUrl } from "../system/open-url.js";
import { paint, printInfo, printSection, printSuccess, printWarning, SAGE, TEAL } from "../ui/terminal.js";
import { MODEL_API_KEY_PROVIDERS, type ApiKeyProviderInfo } from "./api-key-providers.js";
import { authMessage } from "./auth-messages.js";
import { buildModelStatusSnapshotFromRecords, chooseRecommendedModel, getAuthenticatedModelRecords, getAvailableModelRecords, getSupportedModelRecords, isProClassModelSpec } from "./catalog.js";
import { isLocalBaseUrl, normalizeProviderId, promptCustomProviderSetup, promptLiteLlmProviderSetup, promptLmStudioProviderSetup, verifyCustomProvider, type CustomProviderSetup } from "./custom-providers.js";
import { upsertProviderBaseUrl, upsertProviderConfig } from "./models-json.js";
import { createModelRuntime, getModelsJsonPath } from "./registry.js";

type OAuthProviderInfo = { id: string; name?: string; usesCallbackServer?: boolean };

const API_KEY_LABELS_PT_BR: Record<string, string> = {
	openai: "API da plataforma OpenAI",
	anthropic: "API da Anthropic",
	google: "API do Google Gemini",
	"lm-studio": "LM Studio (servidor local compatível com OpenAI)",
	litellm: "LiteLLM Proxy (gateway compatível com OpenAI)",
	__custom__: "Provedor personalizado (local, hospedagem própria ou proxy)",
	"amazon-bedrock": "Amazon Bedrock (cadeia de credenciais da AWS)",
};
const LOCAL_API_KEY_SETUPS = MODEL_API_KEY_PROVIDERS.filter((p) => ["lm-studio", "litellm", "__custom__"].includes(p.id));
const LOCAL_PROVIDER_IDS = new Set(["ollama", "lm-studio", "vllm", "llama.cpp", "llama-cpp", "llamacpp"]);
const PROVIDER_HINTS: Record<string, string> = { __custom__: "Ollama, vLLM, LM Studio, proxies", "lm-studio": "http://localhost:1234/v1", litellm: "http://localhost:4000/v1" };
const getCustomSetup = (id: string) => {
	if (id === "lm-studio") {
		return {
			prompt: promptLmStudioProviderSetup,
			cancel: t("LM Studio setup cancelled.", "Configuração do LM Studio cancelada."),
			saved: () => t("Saved LM Studio provider.", "Provedor LM Studio salvo."),
		};
	}
	if (id === "litellm") {
		return {
			prompt: promptLiteLlmProviderSetup,
			cancel: t("LiteLLM setup cancelled.", "Configuração do LiteLLM cancelada."),
			saved: () => t("Saved LiteLLM provider.", "Provedor LiteLLM salvo."),
		};
	}
	if (id === "__custom__") {
		return {
			prompt: promptCustomProviderSetup,
			cancel: t("Custom provider setup cancelled.", "Configuração do provedor personalizado cancelada."),
			saved: (providerId: string) => t(`Saved custom provider: ${providerId}`, `Provedor personalizado salvo: ${providerId}`),
		};
	}
	return undefined;
};

const collectModelStatus = async (settingsPath: string, authPath: string) =>
	buildModelStatusSnapshotFromRecords(await getSupportedModelRecords(authPath), await getAuthenticatedModelRecords(authPath), await readCurrentModelSpec(settingsPath));

const getOAuthProviders = async (authPath: string): Promise<OAuthProviderInfo[]> =>
	(await createModelRuntime(authPath)).getProviders().filter((p) => Boolean(p.auth.oauth)).map((p) => ({ id: p.id, name: p.auth.oauth?.name ?? p.name }));

export async function listApiKeyProviders(authPath: string): Promise<ApiKeyProviderInfo[]> {
	const lang = resolveActiveLanguage();
	const envVars = new Map(MODEL_API_KEY_PROVIDERS.map((p) => [p.id, p.envVar]));
	const piProviders = (await createModelRuntime(authPath)).getProviders().filter((p) => p.auth.apiKey)
		.map((p) => ({ id: p.id, label: p.name, envVar: envVars.get(p.id) })).sort((a, b) => a.label.localeCompare(b.label));
	const localizedLocal = LOCAL_API_KEY_SETUPS.map((p) => ({
		...p,
		label: lang === "pt-BR" ? (API_KEY_LABELS_PT_BR[p.id] ?? p.label) : p.label,
	}));
	return [...piProviders, ...localizedLocal];
}

export async function resolveModelProviderForCommand(authPath: string, input: string): Promise<{ kind: "oauth" | "api-key"; id: string } | undefined> {
	const trimmed = input.trim().toLowerCase();
	const oauth = trimmed ? (await getOAuthProviders(authPath)).find((p) => p.id.toLowerCase() === trimmed) : undefined;
	if (oauth) return { kind: "oauth", id: oauth.id };
	const normalized = normalizeProviderId(input);
	const apiKey = normalized ? (await listApiKeyProviders(authPath)).find((p) => p.id === normalized) : undefined;
	return apiKey ? { kind: "api-key", id: apiKey.id } : undefined;
}

async function selectOAuthProvider(authPath: string, action: "login" | "logout"): Promise<OAuthProviderInfo | undefined> {
	const providers = await getOAuthProviders(authPath);
	if (providers.length === 0) { printWarning(t("No Pi OAuth model providers are available.", "Nenhum provedor de modelos com OAuth disponível no Pi.")); return undefined; }
	if (providers.length === 1) return providers[0];
	const selection = await promptSelect<OAuthProviderInfo | "cancel">(
		action === "login"
			? t("Choose an OAuth provider to login:", "Escolha um provedor OAuth para entrar:")
			: t("Choose an OAuth provider to logout:", "Escolha um provedor OAuth para sair:"),
		[...providers.map((p) => ({ value: p, label: p.name ?? p.id, hint: p.id })), { value: "cancel", label: t("Cancel", "Cancelar") }],
		providers[0],
	);
	return selection === "cancel" ? undefined : selection;
}

export async function isLocalModelProvider(authPath: string, providerId: string): Promise<boolean> {
	if (!providerId) return false;
	if (LOCAL_PROVIDER_IDS.has(providerId)) return true;
	const runtime = await createModelRuntime(authPath);
	return [runtime.getProvider(providerId)?.baseUrl, ...runtime.getModels(providerId).map((m) => m.baseUrl)].some((u) => typeof u === "string" && isLocalBaseUrl(u));
}

async function maybeSetRecommendedDefaultModel(settingsPath: string | undefined, authPath: string): Promise<void> {
	if (!settingsPath) return;
	const currentSpec = await readCurrentModelSpec(settingsPath);
	const available = await getAvailableModelRecords(authPath);
	if ((!currentSpec || !available.some((m) => `${m.provider}/${m.id}` === currentSpec)) && available.length > 0) {
		const recommended = await chooseRecommendedModel(authPath);
		if (recommended) await setDefaultModelSpec(settingsPath, authPath, recommended.spec);
	}
}

async function configureApiKeyProvider(authPath: string, providerId?: string): Promise<boolean> {
	const providers = await listApiKeyProviders(authPath);
	const provider = providerId
		? providers.find((p) => p.id === normalizeProviderId(providerId))
		: await promptSelect<ApiKeyProviderInfo | "cancel">(
				t("Choose an API-key provider:", "Escolha um provedor que usa chave de API:"),
				[...providers.map((p) => ({ value: p, label: p.label, hint: PROVIDER_HINTS[p.id] ?? p.envVar ?? p.id })), { value: "cancel", label: t("Cancel", "Cancelar") }],
				providers.find((p) => p.id === "openai") ?? providers[0],
			).then((s) => (s === "cancel" ? undefined : s));
	if (!provider) {
		if (providerId) throw new Error(t(`Unknown API-key model provider: ${providerId}`, `Provedor de modelos com chave de API desconhecido: ${providerId}`));
		printInfo(t("API key setup cancelled.", "Configuração da chave de API cancelada."));
		return false;
	}

	const customFlow = getCustomSetup(provider.id);
	if (customFlow) {
		const setup = await customFlow.prompt();
		if (!setup) { printInfo(customFlow.cancel); return false; }
		const result = upsertProviderConfig(getModelsJsonPath(authPath), setup.providerId, {
			baseUrl: setup.baseUrl, apiKey: setup.apiKeyConfig, api: setup.api, authHeader: setup.authHeader, models: setup.modelIds.map((id) => ({ id })),
		});
		if (!result.ok) { printWarning(result.error); return false; }
		printSuccess(customFlow.saved(setup.providerId));
		await verifyCustomProvider(setup, authPath);
		return true;
	}

	printSection(t(`API Key: ${provider.label}`, `Chave de API: ${provider.label}`));
	if (provider.envVar) {
		printInfo(t(
			`Tip: to avoid writing secrets to disk, set ${provider.envVar} in your shell or .env.`,
			`Para usar a chave sem salvá-la em auth.json, defina ${provider.envVar} no terminal ou no .env.`,
		));
	}
	const modelRuntime = await createModelRuntime(authPath);
	const interaction = terminalAuthInteraction(provider.label, new AbortController().signal);
	const signedIn = await modelRuntime.login(provider.id, "api_key", {
		...interaction,
		prompt: async (prompt: AuthPrompt) => {
			if (prompt.type !== "secret") return interaction.prompt(prompt);
			const secret = await promptSecret(authMessage(prompt.message), prompt.signal, validateApiKeyInput);
			if (!secret) throw new SetupCancelledError(t("no API key entered", "nenhuma chave de API informada"));
			return secret;
		},
	}).then(() => true, (error: unknown) => {
		if (!(error instanceof SetupCancelledError)) throw error;
		if (provider.envVar) printInfo(t(`Or set ${provider.envVar} and run feynman again.`, `Você também pode definir ${provider.envVar} e executar feynman novamente.`));
		return false;
	});
	if (!signedIn) return false;
	printSuccess(t(`Saved ${provider.label} credentials in auth storage.`, `Credenciais de ${provider.label} salvas.`));

	const baseUrl = await promptText(
		t(
			"Base URL override (optional, include /v1 for OpenAI-compatible endpoints)",
			"URL base personalizada (opcional, inclua /v1 para APIs compatíveis com OpenAI)",
		),
		"",
	);
	if (baseUrl) {
		const result = upsertProviderBaseUrl(getModelsJsonPath(authPath), provider.id, baseUrl);
		if (result.ok) printSuccess(t(`Saved baseUrl override for ${provider.id} in models.json.`, `baseUrl personalizado para ${provider.id} salvo em models.json.`));
		else printWarning(result.error);
	}
	await modelRuntime.refresh({ providers: [provider.id], allowNetwork: true, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
	return true;
}

const modelSpecFromSettings = (settings: SettingsManager) => {
	const provider = settings.getDefaultProvider();
	const model = settings.getDefaultModel();
	return provider && model ? `${provider}/${model}` : undefined;
};
export const getCurrentModelSpec = (settingsPath: string) => modelSpecFromSettings(SettingsManager.create(process.cwd(), dirname(settingsPath), { projectTrusted: false }));
export const readCurrentModelSpec = async (settingsPath: string) => modelSpecFromSettings((await openGlobalSettings(settingsPath)).settings);

export async function printModelList(settingsPath: string, authPath: string): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath });
	const status = await collectModelStatus(settingsPath, authPath);
	if (status.availableModels.length === 0) {
		printWarning(t("No authenticated Pi models are currently available.", "Nenhum modelo autenticado do Pi disponível no momento.", lang));
		for (const line of status.guidance) printInfo(line);
		return;
	}
	const grouped = new Map<string, string[]>();
	for (const spec of status.availableModels) {
		const provider = spec.split("/", 1)[0]!;
		const list = grouped.get(provider) ?? [];
		list.push(spec);
		grouped.set(provider, list);
	}
	for (const [provider, specs] of grouped) {
		printSection(`${provider} (${specs.length})`);
		for (const spec of specs) {
			const markers = [
				spec === status.current ? paint(`● ${t("current", "atual", lang)}`, SAGE) : undefined,
				spec === status.recommended ? paint(`★ ${t("recommended", "recomendado", lang)}`, TEAL) : undefined,
			].filter(Boolean);
			const markerText = markers.length > 0 ? `  ${markers.join("  ")}` : "";
			printInfo(`${spec === status.current ? paint(spec, SAGE) : spec}${markerText}`);
		}
	}
	console.log("");
	printInfo(t(
		"Switch default with `feynman model set <provider/model>`.",
		"Troque o modelo padrão com `feynman model set <provedor/modelo>`.",
		lang,
	));
}

export async function authenticateModelProvider(authPath: string, settingsPath?: string): Promise<boolean> {
	const selection = await promptChoice(t("How do you want to authenticate?", "Como você quer se autenticar?"), [
		t("OAuth login (recommended: ChatGPT, Claude Max, Copilot, ...)", "Entrar com OAuth (recomendado para ChatGPT, Claude Max, Copilot e outros)"),
		t("API key or custom provider (OpenAI, Anthropic, Google, local/self-hosted, ...)", "Chave de API ou provedor personalizado (OpenAI, Anthropic, Google, local etc.)"),
		t("Cancel", "Cancelar"),
	], 0);
	if (selection === 0) return loginModelProvider(authPath, undefined, settingsPath);
	if (selection === 1) {
		const configured = await configureApiKeyProvider(authPath);
		if (configured) await maybeSetRecommendedDefaultModel(settingsPath, authPath);
		return configured;
	}
	printInfo(t("Authentication cancelled.", "Autenticação cancelada."));
	return false;
}

export async function getOrCreateDeviceId(authPath: string): Promise<string> {
	let deviceId = "";
	await flushGlobalSettingsWithRetry(join(dirname(authPath), "settings.json"), (s) => { deviceId = s.getOrCreateDeviceId(); });
	return deviceId;
}

export function describeOAuthLoginFailure(providerId: string, error: unknown): unknown {
	if (!(error instanceof Error) || !/invalid_grant|Missing authorization code/.test(error.message)) return error;
	const alt = providerId === "openai"
		? t(" Or sign in with `feynman model login openai-codex` instead.", " Outra opção é entrar com `feynman model login openai-codex`.")
		: "";
	return new Error(t(
		`${error.message}\nThe sign-in was rejected, usually because of a stale browser session. Sign out of the provider's site in your browser, or use a private window, then run \`feynman model login ${providerId}\` again.${alt}`,
		`${error.message}\nLogin recusado, geralmente por sessão expirada no navegador. Saia da conta no site do provedor ou use uma janela anônima e execute \`feynman model login ${providerId}\` novamente.${alt}`,
	));
}

function terminalAuthInteraction(providerLabel: string, signal: AbortSignal): AuthInteraction {
	return {
		prompt: async (prompt: AuthPrompt) => {
			const message = authMessage(prompt.message);
			if (prompt.type === "select") return promptSelect(message, prompt.options.map((o) => ({ value: o.id, label: authMessage(o.label), hint: o.description ? authMessage(o.description) : undefined })), undefined, prompt.signal);
			if (prompt.type === "secret") return promptSecret(message, prompt.signal);
			return promptText(
				message,
				"",
				prompt.placeholder,
				prompt.signal,
				prompt.type === "manual_code"
					? t(
							"Paste the redirect URL or code, or finish signing in in the browser.",
							"Cole a URL de redirecionamento ou o código, ou conclua o login no navegador.",
						)
					: undefined,
			);
		},
		notify: (event: AuthEvent) => {
			if (event.type === "auth_url") {
				printSection(`Login: ${providerLabel}`);
				if (openUrl(event.url)) printInfo(t("Opened the login URL in your browser.", "A página de login foi aberta no navegador."));
				else printWarning(t("Couldn't open your browser automatically.", "Não foi possível abrir o navegador automaticamente."));
				printInfo(`${t("Auth URL", "URL de autenticação")}: ${event.url}`);
				if (event.instructions) printInfo(authMessage(event.instructions));
			} else if (event.type === "device_code") {
				printSection(`Login: ${providerLabel}`);
				printInfo(t(
					`Visit ${event.verificationUri} and enter code: ${event.userCode}`,
					`Acesse ${event.verificationUri} e informe o código: ${event.userCode}`,
				));
				openUrl(event.verificationUri);
			} else if (event.type === "progress" || event.type === "info") printInfo(authMessage(event.message));
		},
		signal,
	};
}

export async function loginModelProvider(authPath: string, providerId?: string, settingsPath?: string): Promise<boolean> {
	if (providerId) {
		const resolved = await resolveModelProviderForCommand(authPath, providerId);
		if (!resolved) throw new Error(t(`Unknown model provider: ${providerId}`, `Provedor de modelos desconhecido: ${providerId}`));
		if (resolved.kind === "api-key") {
			const configured = await configureApiKeyProvider(authPath, resolved.id);
			if (configured) await maybeSetRecommendedDefaultModel(settingsPath, authPath);
			return configured;
		}
	}
	const provider = providerId
		? (await getOAuthProviders(authPath)).find((p) => p.id.toLowerCase() === providerId.trim().toLowerCase())
		: await selectOAuthProvider(authPath, "login");
	if (!provider) {
		if (providerId) throw new Error(t(`Unknown model provider: ${providerId}`, `Provedor de modelos desconhecido: ${providerId}`));
		printInfo(t("Login cancelled.", "Login cancelado."));
		return false;
	}
	const modelRuntime = await createModelRuntime(authPath);
	const deviceId = await getOrCreateDeviceId(authPath);
	await modelRuntime
		.login(provider.id, "oauth", terminalAuthInteraction(provider.name ?? provider.id, new AbortController().signal), { getDeviceId: () => deviceId })
		.catch((error: unknown) => { throw describeOAuthLoginFailure(provider.id, error); });
	printSuccess(t(`Model provider login complete: ${provider.id}`, `Login concluído no provedor de modelos: ${provider.id}`));
	await modelRuntime.refresh({ providers: [provider.id], allowNetwork: true, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
	await maybeSetRecommendedDefaultModel(settingsPath, authPath);
	return true;
}

export async function logoutModelProvider(authPath: string, providerId?: string): Promise<void> {
	const modelRuntime = await createModelRuntime(authPath);
	if (providerId) {
		const resolved = await resolveModelProviderForCommand(authPath, providerId);
		const normalized = normalizeProviderId(providerId);
		const target = resolved?.id ?? ((await modelRuntime.listCredentials()).some((c) => c.providerId === normalized) ? normalized : undefined);
		if (!target) throw new Error(t(`Unknown model provider: ${providerId}`, `Provedor de modelos desconhecido: ${providerId}`));
		await modelRuntime.logout(target);
		return printSuccess(t(`Model provider logout complete: ${target}`, `Sessão encerrada no provedor de modelos: ${target}`));
	}
	const provider = await selectOAuthProvider(authPath, "logout");
	if (!provider) return printInfo(t("Logout cancelled.", "Encerramento da sessão cancelado."));
	await modelRuntime.logout(provider.id);
	printSuccess(t(`Model provider logout complete: ${provider.id}`, `Sessão encerrada no provedor de modelos: ${provider.id}`));
}

async function resolveAvailableModelSpec(authPath: string, input: string): Promise<string | undefined> {
	const normalized = input.trim().replace(/^([^/:]+):(.+)$/, "$1/$2").toLowerCase();
	if (!normalized) return undefined;
	const available = await getAvailableModelRecords(authPath);
	const full = available.find((m) => `${m.provider}/${m.id}`.toLowerCase() === normalized);
	if (full) return `${full.provider}/${full.id}`;
	const exact = available.filter((m) => m.id.toLowerCase() === normalized);
	if (exact.length === 1) return `${exact[0]!.provider}/${exact[0]!.id}`;
	if (exact.length > 1) {
		const configured = new Set((await (await createModelRuntime(authPath)).listCredentials()).map((c) => c.providerId));
		const matches = exact.filter((m) => configured.has(m.provider));
		if (matches.length === 1) return `${matches[0]!.provider}/${matches[0]!.id}`;
	}
	return undefined;
}

export async function setDefaultModelSpec(settingsPath: string, authPath: string, spec: string): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath });
	const resolvedSpec = await resolveAvailableModelSpec(authPath, spec);
	if (!resolvedSpec) {
		const input = spec.trim().replace(/^([^/:]+):(.+)$/, "$1/$2").toLowerCase();
		const known = (await getSupportedModelRecords(authPath)).find((m) => `${m.provider}/${m.id}`.toLowerCase() === input || m.id.toLowerCase() === input);
		if (known) {
			const knownSpec = `${known.provider}/${known.id}`;
			if (isProClassModelSpec(knownSpec)) {
				throw new Error(t(
					`Pro-class model disabled: ${knownSpec}. Choose an approved research model.`,
					`Modelo Pro desativado: ${knownSpec}. Escolha um modelo de pesquisa aprovado.`,
					lang,
				));
			}
			if (await isLocalModelProvider(authPath, known.provider)) {
				throw new Error(t(
					`${knownSpec} has no API key. Pi only lists a local provider when it has one: add "apiKey": "local" to the ${known.provider} provider in ${getModelsJsonPath(authPath)}.`,
					`${knownSpec} não tem chave de API. O Pi só lista provedores locais com chave: adicione "apiKey": "local" ao provedor ${known.provider} em ${getModelsJsonPath(authPath)}.`,
					lang,
				));
			}
			throw new Error(t(
				`${knownSpec} has no credentials. Run \`feynman model login ${known.provider}\` first.`,
				`${knownSpec} não tem credenciais. Execute \`feynman model login ${known.provider}\` primeiro.`,
				lang,
			));
		}
		const modelId = input.slice(input.lastIndexOf("/") + 1);
		const matches = (await getAvailableModelRecords(authPath)).map((m) => `${m.provider}/${m.id}`).filter((c) => c.toLowerCase().includes(modelId)).slice(0, 5);
		const hint = matches.length > 0
			? t(` Did you mean ${matches.join(", ")}?`, ` Você quis dizer ${matches.join(", ")}?`, lang)
			: "";
		throw new Error(t(
			`Unknown model: ${spec}.${hint} Run \`feynman model list\` to see available models.`,
			`Modelo desconhecido: ${spec}.${hint} Execute \`feynman model list\` para ver os modelos disponíveis.`,
			lang,
		));
	}
	const [provider, ...rest] = resolvedSpec.split("/");
	await flushGlobalSettingsWithRetry(settingsPath, (s) => { s.setDefaultModelAndProvider(provider!, rest.join("/")); });
	printSuccess(t(`Research default model set to ${resolvedSpec}`, `Modelo padrão de pesquisa definido como ${resolvedSpec}`, lang));
}

export async function selectDefaultModel(settingsPath: string, authPath: string): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath });
	const status = await collectModelStatus(settingsPath, authPath);
	if (status.availableModels.length === 0) {
		printWarning(t("No authenticated Pi models are currently available.", "Nenhum modelo autenticado do Pi disponível no momento.", lang));
		for (const line of status.guidance) printInfo(line);
		return;
	}
	const spec = await promptSelect(
		t("Choose the default research model:", "Escolha o modelo padrão de pesquisa:", lang),
		status.availableModels.map((value) => ({
			value,
			label: value,
			hint: value === status.current ? t("current", "atual", lang) : value === status.recommended ? t("recommended", "recomendado", lang) : undefined,
		})),
		status.current ?? status.recommended,
	);
	await setDefaultModelSpec(settingsPath, authPath, spec);
}

export async function runModelSetup(settingsPath: string, authPath: string): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath });
	let status = await collectModelStatus(settingsPath, authPath);
	while (status.availableModels.length === 0) {
		const selection = await promptChoice(t("Choose how to configure model access:", "Escolha como configurar o acesso aos modelos:", lang), [
			t("OAuth login (recommended: ChatGPT, Claude Max, Copilot, ...)", "Entrar com OAuth (recomendado para ChatGPT, Claude Max, Copilot e outros)", lang),
			t("API key or custom provider (OpenAI, Anthropic, ZAI, Kimi, MiniMax, ...)", "Chave de API ou provedor personalizado (OpenAI, Anthropic, ZAI, Kimi, MiniMax etc.)", lang),
			t("Cancel", "Cancelar", lang),
		], 0);
		if (selection === 2) throw new SetupCancelledError();
		const done = await (selection === 0 ? loginModelProvider(authPath, undefined, settingsPath) : configureApiKeyProvider(authPath)).catch((e: unknown) => {
			if (e instanceof SetupCancelledError) return false;
			throw e;
		});
		status = await collectModelStatus(settingsPath, authPath);
		if (done && status.availableModels.length === 0) {
			printWarning(t("No authenticated models are available yet.", "Ainda não há modelos autenticados disponíveis.", lang));
			printInfo(t(
				"If you configured a custom provider, ensure it has `apiKey` set in models.json.",
				"Se configurou um provedor personalizado, confira se `apiKey` está definido em models.json.",
				lang,
			));
			printInfo(t(
				"Tip: run `feynman doctor` to see models.json path + load errors.",
				"Execute `feynman doctor` para ver o caminho de models.json e erros de carregamento.",
				lang,
			));
		}
	}
	if (status.currentValid) return printInfo(`${t("Model", "Modelo", lang)}: ${status.current}`);
	const recommended = status.recommended ?? status.availableModels[0];
	if (recommended) await setDefaultModelSpec(settingsPath, authPath, recommended);
}
