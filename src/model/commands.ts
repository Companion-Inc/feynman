import type { AuthEvent, AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import { SettingsManager, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { dirname, join } from "node:path";

import { flushGlobalSettingsWithRetry, openGlobalSettings } from "../pi/settings.js";
import { promptChoice, promptSecret, promptSelect, promptText, SetupCancelledError, validateApiKeyInput } from "../setup/prompts.js";
import { openUrl } from "../system/open-url.js";
import { printInfo, printSection, printSuccess, printWarning } from "../ui/terminal.js";
import { MODEL_API_KEY_PROVIDERS, type ApiKeyProviderInfo } from "./api-key-providers.js";
import { buildModelStatusSnapshotFromRecords, chooseRecommendedModel, getAuthenticatedModelRecords, getAvailableModelRecords, getSupportedModelRecords, isProClassModelSpec } from "./catalog.js";
import { isLocalBaseUrl, normalizeProviderId, promptCustomProviderSetup, promptLiteLlmProviderSetup, promptLmStudioProviderSetup, verifyCustomProvider, type CustomProviderSetup } from "./custom-providers.js";
import { upsertProviderBaseUrl, upsertProviderConfig } from "./models-json.js";
import { createModelRuntime, getModelsJsonPath } from "./registry.js";

type OAuthProviderInfo = { id: string; name?: string; usesCallbackServer?: boolean };

const LOCAL_API_KEY_SETUPS = MODEL_API_KEY_PROVIDERS.filter((p) => ["lm-studio", "litellm", "__custom__"].includes(p.id));
const LOCAL_PROVIDER_IDS = new Set(["ollama", "lm-studio", "vllm", "llama.cpp", "llama-cpp", "llamacpp"]);
const PROVIDER_HINTS: Record<string, string> = { __custom__: "Ollama, vLLM, LM Studio, proxies", "lm-studio": "http://localhost:1234/v1", litellm: "http://localhost:4000/v1" };
const CUSTOM_SETUPS: Record<string, { prompt: () => Promise<CustomProviderSetup | undefined>; cancel: string; saved: (id: string) => string }> = {
	"lm-studio": { prompt: promptLmStudioProviderSetup, cancel: "LM Studio setup cancelled.", saved: () => "Saved LM Studio provider." },
	litellm: { prompt: promptLiteLlmProviderSetup, cancel: "LiteLLM setup cancelled.", saved: () => "Saved LiteLLM provider." },
	__custom__: { prompt: promptCustomProviderSetup, cancel: "Custom provider setup cancelled.", saved: (id) => `Saved custom provider: ${id}` },
};

const collectModelStatus = async (settingsPath: string, authPath: string) =>
	buildModelStatusSnapshotFromRecords(await getSupportedModelRecords(authPath), await getAuthenticatedModelRecords(authPath), await readCurrentModelSpec(settingsPath));

const getOAuthProviders = async (authPath: string): Promise<OAuthProviderInfo[]> =>
	(await createModelRuntime(authPath)).getProviders().filter((p) => Boolean(p.auth.oauth)).map((p) => ({ id: p.id, name: p.auth.oauth?.name ?? p.name }));

export async function listApiKeyProviders(authPath: string): Promise<ApiKeyProviderInfo[]> {
	const envVars = new Map(MODEL_API_KEY_PROVIDERS.map((p) => [p.id, p.envVar]));
	const piProviders = (await createModelRuntime(authPath)).getProviders().filter((p) => p.auth.apiKey)
		.map((p) => ({ id: p.id, label: p.name, envVar: envVars.get(p.id) })).sort((a, b) => a.label.localeCompare(b.label));
	return [...piProviders, ...LOCAL_API_KEY_SETUPS];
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
	if (providers.length === 0) { printWarning("No Pi OAuth model providers are available."); return undefined; }
	if (providers.length === 1) return providers[0];
	const selection = await promptSelect<OAuthProviderInfo | "cancel">(
		`Choose an OAuth provider to ${action}:`,
		[...providers.map((p) => ({ value: p, label: p.name ?? p.id, hint: p.id })), { value: "cancel", label: "Cancel" }],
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
				"Choose an API-key provider:",
				[...providers.map((p) => ({ value: p, label: p.label, hint: PROVIDER_HINTS[p.id] ?? p.envVar ?? p.id })), { value: "cancel", label: "Cancel" }],
				providers.find((p) => p.id === "openai") ?? providers[0],
			).then((s) => (s === "cancel" ? undefined : s));
	if (!provider) {
		if (providerId) throw new Error(`Unknown API-key model provider: ${providerId}`);
		printInfo("API key setup cancelled.");
		return false;
	}

	const customFlow = CUSTOM_SETUPS[provider.id];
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

	printSection(`API Key: ${provider.label}`);
	if (provider.envVar) printInfo(`Tip: to avoid writing secrets to disk, set ${provider.envVar} in your shell or .env.`);
	const modelRuntime = await createModelRuntime(authPath);
	const interaction = terminalAuthInteraction(provider.label, new AbortController().signal);
	const signedIn = await modelRuntime.login(provider.id, "api_key", {
		...interaction,
		prompt: async (prompt: AuthPrompt) => {
			if (prompt.type !== "secret") return interaction.prompt(prompt);
			const secret = await promptSecret(prompt.message, prompt.signal, validateApiKeyInput);
			if (!secret) throw new SetupCancelledError("no API key entered");
			return secret;
		},
	}).then(() => true, (error: unknown) => {
		if (!(error instanceof SetupCancelledError)) throw error;
		if (provider.envVar) printInfo(`Or set ${provider.envVar} and run feynman again.`);
		return false;
	});
	if (!signedIn) return false;
	printSuccess(`Saved ${provider.label} credentials in auth storage.`);

	const baseUrl = await promptText("Base URL override (optional, include /v1 for OpenAI-compatible endpoints)", "");
	if (baseUrl) {
		const result = upsertProviderBaseUrl(getModelsJsonPath(authPath), provider.id, baseUrl);
		if (result.ok) printSuccess(`Saved baseUrl override for ${provider.id} in models.json.`);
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
	const status = await collectModelStatus(settingsPath, authPath);
	if (status.availableModels.length === 0) {
		printWarning("No authenticated Pi models are currently available.");
		for (const line of status.guidance) printInfo(line);
		return;
	}
	let lastProvider: string | undefined;
	for (const spec of status.availableModels) {
		const [provider] = spec.split("/", 1);
		if (provider !== lastProvider) { lastProvider = provider; printSection(provider!); }
		const markers = [spec === status.current ? "current" : undefined, spec === status.recommended ? "recommended" : undefined].filter(Boolean);
		printInfo(`${spec}${markers.length > 0 ? ` (${markers.join(", ")})` : ""}`);
	}
}

export async function authenticateModelProvider(authPath: string, settingsPath?: string): Promise<boolean> {
	const selection = await promptChoice("How do you want to authenticate?", [
		"OAuth login (recommended: ChatGPT, Claude Max, Copilot, ...)",
		"API key or custom provider (OpenAI, Anthropic, Google, local/self-hosted, ...)",
		"Cancel",
	], 0);
	if (selection === 0) return loginModelProvider(authPath, undefined, settingsPath);
	if (selection === 1) {
		const configured = await configureApiKeyProvider(authPath);
		if (configured) await maybeSetRecommendedDefaultModel(settingsPath, authPath);
		return configured;
	}
	printInfo("Authentication cancelled.");
	return false;
}

export async function getOrCreateDeviceId(authPath: string): Promise<string> {
	let deviceId = "";
	await flushGlobalSettingsWithRetry(join(dirname(authPath), "settings.json"), (s) => { deviceId = s.getOrCreateDeviceId(); });
	return deviceId;
}

export function describeOAuthLoginFailure(providerId: string, error: unknown): unknown {
	if (!(error instanceof Error) || !/invalid_grant|Missing authorization code/.test(error.message)) return error;
	const alt = providerId === "openai" ? " Or sign in with `feynman model login openai-codex` instead." : "";
	return new Error(`${error.message}\nThe sign-in was rejected, usually because of a stale browser session. Sign out of the provider's site in your browser, or use a private window, then run \`feynman model login ${providerId}\` again.${alt}`);
}

function terminalAuthInteraction(providerLabel: string, signal: AbortSignal): AuthInteraction {
	return {
		prompt: async (prompt: AuthPrompt) => {
			if (prompt.type === "select") return promptSelect(prompt.message, prompt.options.map((o) => ({ value: o.id, label: o.label, hint: o.description })), undefined, prompt.signal);
			if (prompt.type === "secret") return promptSecret(prompt.message, prompt.signal);
			return promptText(prompt.message, "", prompt.placeholder, prompt.signal, prompt.type === "manual_code" ? "Paste the redirect URL or code, or finish signing in in the browser." : undefined);
		},
		notify: (event: AuthEvent) => {
			if (event.type === "auth_url") {
				printSection(`Login: ${providerLabel}`);
				if (openUrl(event.url)) printInfo("Opened the login URL in your browser.");
				else printWarning("Couldn't open your browser automatically.");
				printInfo(`Auth URL: ${event.url}`);
				if (event.instructions) printInfo(event.instructions);
			} else if (event.type === "device_code") {
				printSection(`Login: ${providerLabel}`);
				printInfo(`Visit ${event.verificationUri} and enter code: ${event.userCode}`);
				openUrl(event.verificationUri);
			} else if (event.type === "progress" || event.type === "info") printInfo(event.message);
		},
		signal,
	};
}

export async function loginModelProvider(authPath: string, providerId?: string, settingsPath?: string): Promise<boolean> {
	if (providerId) {
		const resolved = await resolveModelProviderForCommand(authPath, providerId);
		if (!resolved) throw new Error(`Unknown model provider: ${providerId}`);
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
		if (providerId) throw new Error(`Unknown model provider: ${providerId}`);
		printInfo("Login cancelled.");
		return false;
	}
	const modelRuntime = await createModelRuntime(authPath);
	const deviceId = await getOrCreateDeviceId(authPath);
	await modelRuntime
		.login(provider.id, "oauth", terminalAuthInteraction(provider.name ?? provider.id, new AbortController().signal), { getDeviceId: () => deviceId })
		.catch((error: unknown) => { throw describeOAuthLoginFailure(provider.id, error); });
	printSuccess(`Model provider login complete: ${provider.id}`);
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
		if (!target) throw new Error(`Unknown model provider: ${providerId}`);
		await modelRuntime.logout(target);
		return printSuccess(`Model provider logout complete: ${target}`);
	}
	const provider = await selectOAuthProvider(authPath, "logout");
	if (!provider) return printInfo("Logout cancelled.");
	await modelRuntime.logout(provider.id);
	printSuccess(`Model provider logout complete: ${provider.id}`);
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
	const resolvedSpec = await resolveAvailableModelSpec(authPath, spec);
	if (!resolvedSpec) {
		const input = spec.trim().replace(/^([^/:]+):(.+)$/, "$1/$2").toLowerCase();
		const known = (await getSupportedModelRecords(authPath)).find((m) => `${m.provider}/${m.id}`.toLowerCase() === input || m.id.toLowerCase() === input);
		if (known) {
			const knownSpec = `${known.provider}/${known.id}`;
			if (isProClassModelSpec(knownSpec)) throw new Error(`Pro-class model disabled: ${knownSpec}. Choose an approved research model.`);
			if (await isLocalModelProvider(authPath, known.provider)) {
				throw new Error(`${knownSpec} has no API key. Pi only lists a local provider when it has one: add "apiKey": "local" to the ${known.provider} provider in ${getModelsJsonPath(authPath)}.`);
			}
			throw new Error(`${knownSpec} has no credentials. Run \`feynman model login ${known.provider}\` first.`);
		}
		const modelId = input.slice(input.lastIndexOf("/") + 1);
		const matches = (await getAvailableModelRecords(authPath)).map((m) => `${m.provider}/${m.id}`).filter((c) => c.toLowerCase().includes(modelId)).slice(0, 5);
		throw new Error(`Unknown model: ${spec}.${matches.length > 0 ? ` Did you mean ${matches.join(", ")}?` : ""} Run \`feynman model list\` to see available models.`);
	}
	const [provider, ...rest] = resolvedSpec.split("/");
	await flushGlobalSettingsWithRetry(settingsPath, (s) => { s.setDefaultModelAndProvider(provider!, rest.join("/")); });
	printSuccess(`Research default model set to ${resolvedSpec}`);
}

export async function selectDefaultModel(settingsPath: string, authPath: string): Promise<void> {
	const status = await collectModelStatus(settingsPath, authPath);
	if (status.availableModels.length === 0) {
		printWarning("No authenticated Pi models are currently available.");
		for (const line of status.guidance) printInfo(line);
		return;
	}
	const spec = await promptSelect(
		"Choose the default research model:",
		status.availableModels.map((value) => ({ value, label: value, hint: value === status.current ? "current" : value === status.recommended ? "recommended" : undefined })),
		status.current ?? status.recommended,
	);
	await setDefaultModelSpec(settingsPath, authPath, spec);
}

export async function runModelSetup(settingsPath: string, authPath: string): Promise<void> {
	let status = await collectModelStatus(settingsPath, authPath);
	while (status.availableModels.length === 0) {
		const selection = await promptChoice("Choose how to configure model access:", [
			"OAuth login (recommended: ChatGPT, Claude Max, Copilot, ...)",
			"API key or custom provider (OpenAI, Anthropic, ZAI, Kimi, MiniMax, ...)",
			"Cancel",
		], 0);
		if (selection === 2) throw new SetupCancelledError();
		const done = await (selection === 0 ? loginModelProvider(authPath, undefined, settingsPath) : configureApiKeyProvider(authPath)).catch((e: unknown) => {
			if (e instanceof SetupCancelledError) return false;
			throw e;
		});
		status = await collectModelStatus(settingsPath, authPath);
		if (done && status.availableModels.length === 0) {
			printWarning("No authenticated models are available yet.");
			printInfo("If you configured a custom provider, ensure it has `apiKey` set in models.json.");
			printInfo("Tip: run `feynman doctor` to see models.json path + load errors.");
		}
	}
	if (status.currentValid) return printInfo(`Model: ${status.current}`);
	const recommended = status.recommended ?? status.availableModels[0];
	if (recommended) await setDefaultModelSpec(settingsPath, authPath, recommended);
}
