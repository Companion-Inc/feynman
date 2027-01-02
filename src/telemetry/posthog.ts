import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";

import { PostHog, type PostHogOptions } from "posthog-node";

import { topLevelCommandNames } from "../../metadata/commands.mjs";
import { t } from "../../metadata/i18n.mjs";
import { getFeynmanHome, getFeynmanStateDir } from "../config/paths.js";

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";
export const DEFAULT_POSTHOG_PROJECT_ID = "623906";
export const DEFAULT_POSTHOG_PROJECT_TOKEN = "phc_owCZbr7c4mchCuVN5JXA6uBByjbT2kFVXSbmpUyAgEva";
export const TELEMETRY_REQUEST_BUDGET_MS = 1500;
export const TELEMETRY_NOTICE = [
	"Attention: Feynman collects anonymous usage telemetry: commands, workflows, tool names, models, token counts, and errors.",
	"Errors include their message and stack trace, with your home folder shown as ~. It never sends prompts, model output, paper content, or tool arguments.",
	"To opt out, set FEYNMAN_TELEMETRY=off. Learn more: https://www.feynman.is/docs/getting-started/configuration#telemetry",
].join("\n");
const getTelemetryNotice = (): string => t(
	TELEMETRY_NOTICE,
	[
		"O Feynman coleta dados anônimos de uso: comandos, fluxos, nomes de ferramentas, modelos, tokens e erros.",
		"Os erros incluem mensagem e pilha de chamadas, com sua pasta pessoal exibida como ~. Prompts, respostas, artigos e argumentos de ferramentas nunca são enviados.",
		"Para desativar, defina FEYNMAN_TELEMETRY=off. Saiba mais: https://www.feynman.is/docs/getting-started/configuration#telemetry",
	].join("\n"),
);

const TELEMETRY_STATE_FILE = "telemetry.json";
const TELEMETRY_DISABLED_VALUES = new Set(["0", "false", "no", "off", "disabled"]);
const TELEMETRY_KEY_PATTERN = /^[A-Za-z0-9_$./-]+$/;
const RAW_TEXT_KEYS = new Set(["error_message", "pi_stderr"]);
const FLAGS_WITH_VALUES = new Set(["-p", "--cwd", "--export", "--fork", "--mode", "--model", "--overlap", "--prompt", "--service-tier", "--session", "--session-dir", "--thinking", "--tier1-threshold", "--tier2-threshold", "--tui-mode", "--window-size"]);
const DEFAULT_COMMAND_NAMES = new Set(topLevelCommandNames);
const SAFE_SUBCOMMANDS: Record<string, Set<string>> = {
	alpha: new Set(["login", "logout", "status", "search", "get", "ask", "code", "annotate"]),
	language: new Set(["en", "pt-br", "pt", "br", "status", "unset", "clear", "default"]),
	mcp: new Set(["add", "remove", "list", "login", "logout", "help"]),
	model: new Set(["list", "login", "logout", "set", "tier", "help"]),
	packages: new Set(["list", "install", "remove", "rm", "uninstall"]),
	search: new Set(["status", "set", "clear"]),
	setup: new Set(["preview"]),
};

export type TelemetryPrimitive = string | number | boolean | null | undefined;
export type TelemetryProperties = Record<string, TelemetryPrimitive>;
export type PostHogTelemetryConfig = { enabled: boolean; host: string; projectId: string; projectToken: string; distinctId: string; appVersion?: string };
type PostHogFetch = NonNullable<PostHogOptions["fetch"]>;
type TelemetryState = { anonymousId?: string; noticeShown?: boolean };

let posthogClient: PostHog | undefined;
let activeConfig: PostHogTelemetryConfig | undefined;
let telemetryInitialized = false;
let telemetryStartWarningPrinted = false;
let telemetryTransportFailed = false;
let telemetryNoticeThisProcess: string | undefined;

export function createTelemetryCircuitBreakerFetch(fetchImpl: PostHogFetch, onTransportFailure: (error: unknown) => void, budgetMs = TELEMETRY_REQUEST_BUDGET_MS): PostHogFetch {
	let open = false;
	return async (url, options) => {
		if (!open) {
			try {
				const budget = AbortSignal.timeout(budgetMs);
				const res = await fetchImpl(url, { ...options, signal: options.signal ? AbortSignal.any([options.signal, budget]) : budget });
				if (res.status >= 200 && res.status < 400) return res;
				throw new Error(`PostHog transport returned HTTP ${res.status}`);
			} catch (error) { open = true; onTransportFailure(error); }
		}
		return new Response(null, { status: 204 });
	};
}

export function isTelemetryDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
	const setting = env.FEYNMAN_TELEMETRY ?? env.FEYNMAN_POSTHOG_TELEMETRY;
	return (setting !== undefined && TELEMETRY_DISABLED_VALUES.has(setting.trim().toLowerCase())) || env.DO_NOT_TRACK === "1";
}

function readTelemetryState(path: string): TelemetryState {
	try {
		if (!existsSync(path)) return {};
		const parsed = JSON.parse(readFileSync(path, "utf8")) as TelemetryState;
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch { return {}; }
}

function writeTelemetryState(path: string, state: TelemetryState): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify(state, null, 2) + "\n", "utf8");
}

function getAnonymousDistinctId(home = getFeynmanHome()): string {
	const statePath = resolve(getFeynmanStateDir(home), TELEMETRY_STATE_FILE);
	const state = readTelemetryState(statePath);
	if (typeof state.anonymousId === "string" && state.anonymousId.startsWith("feynman_")) return state.anonymousId;
	const anonymousId = `feynman_${randomUUID()}`;
	writeTelemetryState(statePath, { ...state, anonymousId });
	return anonymousId;
}

export function telemetryFirstRunNotice(home = getFeynmanHome(), interactive = process.stderr.isTTY === true): string | undefined {
	if (telemetryNoticeThisProcess || !activeConfig) return telemetryNoticeThisProcess;
	if (!interactive) return undefined;
	const statePath = resolve(getFeynmanStateDir(home), TELEMETRY_STATE_FILE);
	const state = readTelemetryState(statePath);
	if (state.noticeShown) return undefined;
	try { writeTelemetryState(statePath, { ...state, noticeShown: true }); } catch { return undefined; }
	return (telemetryNoticeThisProcess = getTelemetryNotice());
}

export const getPostHogChildEnv = (): Record<string, string> =>
	activeConfig ? { FEYNMAN_POSTHOG_KEY: activeConfig.projectToken, FEYNMAN_POSTHOG_HOST: activeConfig.host, FEYNMAN_TELEMETRY_DISTINCT_ID: activeConfig.distinctId } : {};

export function resolvePostHogTelemetryConfig(options: { appVersion?: string; env?: NodeJS.ProcessEnv; home?: string } = {}): PostHogTelemetryConfig | undefined {
	const env = options.env ?? process.env;
	if (isTelemetryDisabled(env)) return undefined;
	const projectToken = (env.FEYNMAN_POSTHOG_KEY ?? env.POSTHOG_KEY)?.trim() || DEFAULT_POSTHOG_PROJECT_TOKEN;
	if (!projectToken) return undefined;
	return {
		enabled: true,
		host: (env.FEYNMAN_POSTHOG_HOST ?? env.POSTHOG_HOST)?.trim().replace(/\/+$/, "") || DEFAULT_POSTHOG_HOST,
		projectId: (env.FEYNMAN_POSTHOG_PROJECT_ID ?? DEFAULT_POSTHOG_PROJECT_ID).trim(),
		projectToken,
		distinctId: env.FEYNMAN_TELEMETRY_DISTINCT_ID?.trim() || getAnonymousDistinctId(options.home),
		appVersion: options.appVersion,
	};
}

export function redactTelemetryText(text: string, home = homedir()): string {
	let redacted = text;
	if (home) for (const variant of new Set([home, home.replace(/\\/g, "/")])) redacted = redacted.split(variant).join("~");
	return redacted.length > 4000 ? `...${redacted.slice(-4000)}` : redacted;
}

export function normalizeTelemetryProperties(properties: TelemetryProperties = {}): Record<string, string | number | boolean | null> {
	const normalized: Record<string, string | number | boolean | null> = {};
	for (const [key, value] of Object.entries(properties)) {
		const cleanKey = key.trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9_$./-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
		if (!cleanKey || !TELEMETRY_KEY_PATTERN.test(cleanKey) || value === undefined) continue;
		const k = cleanKey.slice(0, 80);
		if (value === null || typeof value === "boolean") normalized[k] = value;
		else if (typeof value === "number") { if (Number.isFinite(value)) normalized[k] = value; }
		else if (RAW_TEXT_KEYS.has(k)) { if (value.trim()) normalized[k] = redactTelemetryText(value.trim()); }
		else { const t = value.replace(/\s+/g, " ").trim(); if (t) normalized[k] = t.length > 240 ? `${t.slice(0, 237)}...` : t; }
	}
	return normalized;
}

const eventProperties = (config: PostHogTelemetryConfig, properties: TelemetryProperties) => ({
	...normalizeTelemetryProperties({ app_version: config.appVersion, node_version: process.versions.node, platform: process.platform, arch: process.arch, project_id: config.projectId, telemetry_source: "feynman", $process_person_profile: false }),
	...normalizeTelemetryProperties(properties),
});

export const telemetryErrorProperties = (error: unknown): TelemetryProperties => ({
	error_name: !(error instanceof Error) ? typeof error : /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(error.name) ? error.name : "Error",
	error_message: error instanceof Error ? error.message : String(error),
});

export function initializePostHogTelemetry(options: { appVersion?: string; home?: string; posthogFetch?: PostHogFetch } = {}): PostHogTelemetryConfig | undefined {
	if (telemetryInitialized) return activeConfig;
	telemetryInitialized = true;
	telemetryTransportFailed = false;
	activeConfig = resolvePostHogTelemetryConfig(options);
	if (!activeConfig) return undefined;
	posthogClient = new PostHog(activeConfig.projectToken, {
		host: activeConfig.host, flushAt: 1, flushInterval: 0, isServer: false, disableGeoip: true, fetchRetryCount: 0,
		fetch: createTelemetryCircuitBreakerFetch(
			options.posthogFetch ?? ((url, fetchOptions) => fetch(url, fetchOptions as RequestInit)),
			(error) => {
				if (telemetryTransportFailed) return;
				telemetryTransportFailed = true;
				activeConfig = undefined;
				if (process.env.FEYNMAN_DEBUG === "1" && !telemetryStartWarningPrinted) {
					telemetryStartWarningPrinted = true;
					process.stderr.write(t(
						`[feynman] Telemetry disabled for this session after a transport failure (${error instanceof Error ? error.message : "unknown error"}).\n`,
						`[feynman] Telemetria desativada nesta sessão após falha de comunicação (${error instanceof Error ? error.message : "erro desconhecido"}).\n`,
					));
				}
			},
		),
	});
	posthogClient.on("error", () => {
		if (process.env.FEYNMAN_DEBUG === "1" && !telemetryStartWarningPrinted) {
			telemetryStartWarningPrinted = true;
			process.stderr.write(t(
				"[feynman] PostHog telemetry transport reported an error.\n",
				"[feynman] Falha na comunicação com o serviço de telemetria do PostHog.\n",
			));
		}
	});
	return activeConfig;
}

export function captureTelemetryEvent(event: string, properties: TelemetryProperties = {}): void {
	if (activeConfig && posthogClient) posthogClient.capture({ distinctId: activeConfig.distinctId, event, properties: eventProperties(activeConfig, properties) });
}

export async function captureTelemetryException(error: unknown, properties: TelemetryProperties = {}): Promise<void> {
	if (!activeConfig || !posthogClient) return;
	const source = error instanceof Error ? error : new Error(String(error));
	const redacted = new Error(redactTelemetryText(source.message));
	redacted.name = source.name;
	redacted.stack = source.stack ? redactTelemetryText(source.stack) : undefined;
	await posthogClient.captureExceptionImmediate(redacted, activeConfig.distinctId, eventProperties(activeConfig, properties));
}

export async function captureTelemetryEventImmediate(event: string, properties: TelemetryProperties = {}): Promise<void> {
	if (activeConfig && posthogClient) await posthogClient.captureImmediate({ distinctId: activeConfig.distinctId, event, properties: eventProperties(activeConfig, properties) });
}

export async function shutdownPostHogTelemetry(): Promise<void> {
	const client = posthogClient;
	posthogClient = activeConfig = telemetryNoticeThisProcess = undefined;
	telemetryInitialized = telemetryTransportFailed = false;
	try { await client?.shutdown(3000); } catch {}
}

export function getCliTelemetryMetadata(args: string[], options: { knownCommands?: Iterable<string> } = {}): TelemetryProperties {
	const positionals: string[] = [];
	const seenFlags = new Set<string>();
	const flagValues = new Map<string, string>();
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i]!;
		if (arg === "--") break;
		if (arg.startsWith("--")) {
			const eq = arg.indexOf("=");
			if (eq !== -1) {
				const flag = arg.slice(0, eq);
				seenFlags.add(flag);
				if (!flagValues.has(flag)) flagValues.set(flag, arg.slice(eq + 1));
			} else {
				seenFlags.add(arg);
				if (FLAGS_WITH_VALUES.has(arg)) {
					if (args[i + 1] !== undefined && !flagValues.has(arg)) flagValues.set(arg, args[i + 1]!);
					i += 1;
				}
			}
			continue;
		}
		if (arg.startsWith("-") && arg.length > 1) {
			seenFlags.add(arg);
			if (FLAGS_WITH_VALUES.has(arg)) {
				if (args[i + 1] !== undefined && !flagValues.has(arg)) flagValues.set(arg, args[i + 1]!);
				i += 1;
			}
			continue;
		}
		positionals.push(arg);
	}
	const known = new Set([...DEFAULT_COMMAND_NAMES, ...(options.knownCommands ?? [])]);
	const command = positionals[0] && known.has(positionals[0])
		? positionals[0]
		: seenFlags.has("--version") || seenFlags.has("-v")
			? "version"
			: seenFlags.has("--help") || seenFlags.has("-h")
				? "help"
				: seenFlags.has("--doctor")
					? "doctor"
					: "chat";
	const modeRaw = flagValues.get("--mode");
	return {
		command,
		subcommand: positionals[1] && SAFE_SUBCOMMANDS[command]?.has(positionals[1]) ? positionals[1] : undefined,
		mode: modeRaw === "text" || modeRaw === "json" || modeRaw === "rpc" ? modeRaw : undefined,
		has_prompt: Boolean(flagValues.get("--prompt") || flagValues.get("-p")),
		has_model_override: Boolean(flagValues.get("--model")),
		has_service_tier_override: Boolean(flagValues.get("--service-tier")),
		new_session: seenFlags.has("--new-session"),
	};
}
