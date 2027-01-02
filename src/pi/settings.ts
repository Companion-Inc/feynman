import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { resolveCliModel, SettingsManager, type ModelRuntime, type PackageSource } from "@earendil-works/pi-coding-agent";

import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { parseJsonText } from "../config/json-file.js";
import { choosePreferredModelRecord, getAvailableModelRecords } from "../model/catalog.js";
import { migrateBareEnvApiKeys } from "../model/models-json.js";
import { getModelsJsonPath } from "../model/registry.js";
import { BUNDLED_PI_PACKAGES, getFeynmanPackageSources, resolvePackageRoot } from "./runtime.js";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type FeynmanSettingsSnapshot = { sessionDir?: string; currentModelSpec?: string; shellPath?: string };

const THINKING_LEVELS = new Set<string>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const LEGACY_RESEARCHER_EXTENSION_MARKER = "_feynmanResearchToolsExtension";
const SETTINGS_LOCK_TIMEOUT_MS = 15_000;
const SETTINGS_LOCK_STALE_MS = 10_000;
const PI_SETTING_SETTERS: Record<string, (settings: SettingsManager, value: never) => void> = {
	theme: (s, v: string) => s.setTheme(v),
	quietStartup: (s, v: Parameters<SettingsManager["setQuietStartup"]>[0]) => s.setQuietStartup(v),
	collapseChangelog: (s, v: boolean) => s.setCollapseChangelog(v),
	editorPaddingX: (s, v: number) => s.setEditorPaddingX(v),
	showHardwareCursor: (s, v: boolean) => s.setShowHardwareCursor(v),
	defaultThinkingLevel: (s, v: ThinkingLevel) => s.setDefaultThinkingLevel(v),
};

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isLockError = (e: unknown): boolean => (e as NodeJS.ErrnoException | undefined)?.code === "ELOCKED";
const lockDelay = () => new Promise<void>((r) => setTimeout(r, 50 + Math.random() * 150));

export function parseModelSpec(spec: string, modelLookup: Pick<ModelRuntime, "getModel">) {
	const trimmed = spec.trim();
	for (const sep of ["/", ":"] as const) {
		const idx = trimmed.indexOf(sep);
		if (idx <= 0 || idx === trimmed.length - 1) continue;
		const model = modelLookup.getModel(trimmed.slice(0, idx), trimmed.slice(idx + 1));
		if (model) return model;
	}
	return undefined;
}

export function canonicalizeModelSpec(spec: string, modelLookup: Pick<ModelRuntime, "getModel">): string | undefined {
	const model = parseModelSpec(spec, modelLookup);
	return model ? `${model.provider}/${model.id}` : undefined;
}

export function resolveExplicitModelSpec(spec: string, modelRuntime: ModelRuntime): string | undefined {
	const exact = canonicalizeModelSpec(spec, modelRuntime);
	if (exact) return exact;
	let result = resolveCliModel({ cliModel: spec.trim(), modelRuntime });
	if (!result.model) return undefined;
	if (!modelRuntime.hasConfiguredAuth(result.model.provider)) {
		for (const provider of new Set(modelRuntime.getAvailableSnapshot().map((m) => m.provider))) {
			const signedIn = resolveCliModel({ cliProvider: provider, cliModel: spec.trim(), modelRuntime });
			if (signedIn.model && !signedIn.warning) { result = signedIn; break; }
		}
	}
	return `${result.model!.provider}/${result.model!.id}${result.thinkingLevel ? `:${result.thinkingLevel}` : ""}`;
}

export const normalizeThinkingLevel = (value: string | undefined): ThinkingLevel | undefined => {
	const normalized = value?.toLowerCase();
	return normalized && THINKING_LEVELS.has(normalized) ? (normalized as ThinkingLevel) : undefined;
};

function readConfigObject(path: string, label: string, labelPtBr: string): { source: string; value: Record<string, unknown> } {
	const source = readFileSync(path, "utf8");
	let value: unknown;
	try { value = parseJsonText(source); } catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(t(
			`Invalid ${label} at ${path}: ${detail}. Fix the JSON or delete the file. The file was not changed.`,
			`${labelPtBr} em ${path}: ${detail}. Corrija o JSON ou exclua o arquivo. O arquivo não foi alterado.`,
		));
	}
	if (!isRecord(value)) {
		throw new Error(t(
			`Invalid ${label} at ${path}: expected a JSON object. The file was not changed.`,
			`${labelPtBr} em ${path}: esperava-se um objeto JSON. O arquivo não foi alterado.`,
		));
	}
	return { source, value };
}

function prepareSubagentDefaults(settingsPath: string) {
	const path = join(dirname(settingsPath), "extensions", "subagent", "config.json");
	const existing = existsSync(path) ? readConfigObject(path, "subagent config", "Configuração inválida dos subagentes") : undefined;
	const config = existing?.value ?? {};
	if (config.missions !== undefined && !isRecord(config.missions)) {
		throw new Error(t(
			`Invalid subagent config at ${path}: missions must be an object. The file was not changed.`,
			`Configuração inválida dos subagentes em ${path}: missions deve ser um objeto. O arquivo não foi alterado.`,
		));
	}
	const missions = config.missions ?? {};
	for (const [key, val] of [["missions.enabled", missions.enabled], ["fleetView", config.fleetView], ["asyncByDefault", config.asyncByDefault]] as const) {
		if (val !== undefined && typeof val !== "boolean") {
			throw new Error(t(
				`Invalid subagent config at ${path}: ${key} must be a boolean. The file was not changed.`,
				`Configuração inválida dos subagentes em ${path}: ${key} deve ser booleano. O arquivo não foi alterado.`,
			));
		}
	}
	if (config.singleRunOutputBaseDir !== undefined && typeof config.singleRunOutputBaseDir !== "string") {
		throw new Error(t(
			`Invalid subagent config at ${path}: singleRunOutputBaseDir must be a string. The file was not changed.`,
			`Configuração inválida dos subagentes em ${path}: singleRunOutputBaseDir deve ser uma string. O arquivo não foi alterado.`,
		));
	}
	const hasBom = existing?.source.startsWith("\uFEFF") ?? false;
	if (missions.enabled !== undefined && config.fleetView !== undefined && config.asyncByDefault !== undefined && config.singleRunOutputBaseDir !== undefined) {
		return hasBom && existing ? { path, original: existing.source, content: existing.source.slice(1) } : undefined;
	}
	const next = { ...config, missions: { ...missions, enabled: missions.enabled ?? false }, fleetView: config.fleetView ?? false, asyncByDefault: config.asyncByDefault ?? true, singleRunOutputBaseDir: config.singleRunOutputBaseDir ?? "." };
	return { path, original: existing?.source, content: `${JSON.stringify(next, null, 2)}\n` };
}

function packageSourceName(source: string): string | undefined {
	if (source.startsWith("npm:")) return source.slice(4).match(/^(@?[^@]+)/)?.[1];
	const manifestPath = join(source, "package.json");
	try { return existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: string }).name : undefined; } catch { return undefined; }
}

export function reconcileFeynmanPackages(packages: unknown, appRoot: string): PackageSource[] {
	const feynmanName = (JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8")) as { name: string }).name;
	const managedNames = new Set<string>([feynmanName, "@companion-ai/alpha-hub", "pi-otel", "@kaiserlich-dev/pi-session-search", ...BUNDLED_PI_PACKAGES]);
	const userPackages = (Array.isArray(packages) ? (packages as PackageSource[]) : []).filter((entry) => {
		const source = typeof entry === "string" ? entry : entry.source;
		const name = typeof source === "string" ? packageSourceName(source) : undefined;
		return !name || !managedNames.has(name);
	});
	return [...getFeynmanPackageSources(appRoot), ...userPackages];
}

export function feynmanSubagentExtensions(appRoot: string): string[] {
	const webAccess = resolvePackageRoot(appRoot, "pi-web-access");
	return [join(appRoot, "extensions", "research-tools.ts"), ...(webAccess ? [webAccess] : [])];
}

const isFeynmanSubagentExtension = (path: unknown) =>
	typeof path === "string" && (/[\\/]extensions[\\/]research-tools\.ts$/.test(path) || /[\\/]pi-web-access$/.test(path));

export async function openGlobalSettings(settingsPath: string, options: { cwd?: string; timeoutMs?: number } = {}): Promise<{ settings: SettingsManager; loadError?: Error }> {
	const cwd = options.cwd ?? process.cwd();
	const agentDir = dirname(settingsPath);
	const timeoutMs = options.timeoutMs ?? SETTINGS_LOCK_TIMEOUT_MS;
	const load = () => {
		const settings = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
		return { settings, loadError: settings.drainErrors().find((e) => e.scope === "global")?.error };
	};
	let opened = load();
	for (const started = Date.now(); isLockError(opened.loadError) && Date.now() - started < timeoutMs; ) { await lockDelay(); opened = load(); }
	return opened;
}

export async function withSettingsFileLock<T>(settingsPath: string, fn: () => T, timeoutMs = SETTINGS_LOCK_TIMEOUT_MS): Promise<T> {
	mkdirSync(dirname(settingsPath), { recursive: true });
	const lockPath = `${settingsPath}.lock`;
	const started = Date.now();
	while (true) {
		try { mkdirSync(lockPath); break; } catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			try { if (statSync(lockPath).mtimeMs < Date.now() - SETTINGS_LOCK_STALE_MS) { rmSync(lockPath, { recursive: true, force: true }); continue; } } catch (e) {
				if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
			}
			if (Date.now() - started >= timeoutMs) throw Object.assign(new Error(t("Lock file is already being held", "Já existe um bloqueio de gravação")), { code: "ELOCKED", file: settingsPath });
			await lockDelay();
		}
	}
	try { return fn(); } finally { rmSync(lockPath, { recursive: true, force: true }); }
}

export async function flushGlobalSettingsWithRetry(
	settingsPath: string,
	apply: (settings: SettingsManager) => void,
	options: { initial?: SettingsManager; cwd?: string; timeoutMs?: number } = {},
): Promise<SettingsManager> {
	const timeoutMs = options.timeoutMs ?? SETTINGS_LOCK_TIMEOUT_MS;
	const started = Date.now();
	let settings = options.initial;
	while (true) {
		if (!settings) {
			const opened = await openGlobalSettings(settingsPath, { cwd: options.cwd, timeoutMs: Math.max(250, timeoutMs - (Date.now() - started)) });
			if (opened.loadError) throw opened.loadError;
			settings = opened.settings;
		}
		apply(settings);
		await settings.flush();
		const [writeError] = settings.drainErrors();
		if (!writeError) return settings;
		if (!isLockError(writeError.error) || Date.now() - started >= timeoutMs) throw writeError.error;
		await lockDelay();
		settings = undefined;
	}
}

function writeFileAtomically(filePath: string, content: string): void {
	const dir = dirname(filePath);
	mkdirSync(dir, { recursive: true });
	const tempPath = join(dir, `.${randomUUID()}.tmp`);
	try { writeFileSync(tempPath, content, "utf8"); renameSync(tempPath, filePath); } catch (error) {
		try { rmSync(tempPath, { force: true }); } catch {}
		throw error;
	}
}

function formatSettingsLoadError(settingsPath: string, loadError?: Error): Error {
	const lang = resolveActiveLanguage({ settingsPath });
	if (isLockError(loadError)) {
		const msg = loadError?.message ?? "ELOCKED";
		return new Error(t(
			`Could not open Feynman settings at ${settingsPath}: settings lock is still held (${msg}). Wait for other Feynman processes to finish, or remove ${settingsPath}.lock if none are running. The file was not changed.`,
			`Não foi possível abrir as configurações do Feynman em ${settingsPath}: o arquivo ainda está bloqueado (${msg}). Aguarde os outros processos do Feynman terminarem ou remova ${settingsPath}.lock se não houver nenhum em execução. O arquivo não foi alterado.`,
			lang,
		));
	}
	const errno = (loadError as NodeJS.ErrnoException | undefined)?.code;
	const isJsonError = !loadError || (!errno && (loadError instanceof SyntaxError || /\b(?:unexpected token|unexpected end|unterminated|expected a json|invalid json|json at position|json5)\b/i.test(loadError.message)));
	return new Error(isJsonError
		? t(
				`Invalid Feynman settings at ${settingsPath}: ${loadError?.message ?? "expected a JSON object"}. Fix the JSON or delete the file. The file was not changed.`,
				`Configurações inválidas do Feynman em ${settingsPath}: ${loadError?.message ?? "esperava-se um objeto JSON"}. Corrija o JSON ou exclua o arquivo. O arquivo não foi alterado.`,
				lang,
			)
		: t(
				`Could not read Feynman settings at ${settingsPath}: ${loadError.message}. Check directory permissions and disk access. The file was not changed.`,
				`Não foi possível ler as configurações do Feynman em ${settingsPath}: ${loadError.message}. Verifique as permissões da pasta e o acesso ao disco. O arquivo não foi alterado.`,
				lang,
			));
}

export async function ensureFeynmanSettings(
	settingsPath: string, bundledSettingsPath: string, appRoot: string, defaultThinkingLevel: ThinkingLevel, authPath: string,
): Promise<FeynmanSettingsSnapshot> {
	const subagentDefaults = prepareSubagentDefaults(settingsPath);
	const { settings: initialSettings, loadError } = await openGlobalSettings(settingsPath);
	if (loadError || !isRecord(initialSettings.getGlobalSettings())) throw formatSettingsLoadError(settingsPath, loadError);
	const defaults = readConfigObject(bundledSettingsPath, "bundled Feynman settings", "Configurações padrão inválidas do Feynman").value;
	migrateBareEnvApiKeys(getModelsJsonPath(authPath));

	const preferredModel = !initialSettings.getDefaultProvider() || !initialSettings.getDefaultModel()
		? choosePreferredModelRecord(await getAvailableModelRecords(authPath)) : undefined;

	if (subagentDefaults && (existsSync(subagentDefaults.path) ? readFileSync(subagentDefaults.path, "utf8") : undefined) === subagentDefaults.original) {
		mkdirSync(dirname(subagentDefaults.path), { recursive: true });
		try { writeFileSync(subagentDefaults.path, subagentDefaults.content, { encoding: "utf8", mode: 0o600, flag: subagentDefaults.original === undefined ? "wx" : "w" }); } catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
	await withSettingsFileLock(settingsPath, () => {
		const existingFile = existsSync(settingsPath) ? readConfigObject(settingsPath, "Feynman settings", "Configurações inválidas do Feynman") : undefined;
		const existing = existingFile?.value ?? {};
		const hasBom = existingFile?.source.startsWith("\uFEFF") ?? false;
		const settings = structuredClone(existing);
		for (const [key, value] of Object.entries(defaults)) if (!(key in PI_SETTING_SETTERS) && settings[key] === undefined) settings[key] = value;
		const researcher = isRecord(settings.subagents) && isRecord(settings.subagents.agentOverrides) ? settings.subagents.agentOverrides.researcher : undefined;
		if (isRecord(researcher) && typeof researcher[LEGACY_RESEARCHER_EXTENSION_MARKER] === "string") {
			const managedPath = researcher[LEGACY_RESEARCHER_EXTENSION_MARKER];
			delete researcher[LEGACY_RESEARCHER_EXTENSION_MARKER];
			if (Array.isArray(researcher.subagentOnlyExtensions)) {
				const kept = researcher.subagentOnlyExtensions.filter((e) => e !== managedPath);
				if (kept.length > 0) researcher.subagentOnlyExtensions = kept;
				else delete researcher.subagentOnlyExtensions;
			}
		}
		if (isRecord(settings.retry) && JSON.stringify(settings.retry) === '{"maxRetries":6,"baseDelayMs":5000}') delete settings.retry;
		if (settings.subagents === undefined) settings.subagents = {};
		if (isRecord(settings.subagents)) {
			if (settings.subagents.agentExcludeDirs === undefined) settings.subagents.agentExcludeDirs = ["~/.agents"];
			const current = settings.subagents.defaultSubagentOnlyExtensions;
			if (current === undefined || (Array.isArray(current) && current.every(isFeynmanSubagentExtension))) {
				settings.subagents.defaultSubagentOnlyExtensions = feynmanSubagentExtensions(appRoot);
			}
		}
		if (JSON.stringify(settings) !== JSON.stringify(existing)) {
			writeFileAtomically(settingsPath, JSON.stringify(settings, null, 2) + "\n");
		} else if (hasBom && existingFile) {
			writeFileAtomically(settingsPath, existingFile.source.slice(1));
		}
	});
	const settings = await flushGlobalSettingsWithRetry(settingsPath, (manager) => {
		const loaded = manager.getGlobalSettings() as Record<string, unknown>;
		for (const [key, value] of Object.entries({ ...defaults, defaultThinkingLevel })) if (loaded[key] === undefined) PI_SETTING_SETTERS[key]?.(manager, value as never);
		const packages = reconcileFeynmanPackages(loaded.packages, appRoot);
		if (JSON.stringify(packages) !== JSON.stringify(loaded.packages)) manager.setPackages(packages);
		if ((!manager.getDefaultProvider() || !manager.getDefaultModel()) && preferredModel) manager.setDefaultModelAndProvider(preferredModel.provider, preferredModel.id);
	}, { initial: initialSettings });
	const provider = settings.getDefaultProvider();
	const model = settings.getDefaultModel();
	return { sessionDir: settings.getSessionDir(), currentModelSpec: provider && model ? `${provider}/${model}` : undefined, shellPath: settings.getShellPath() };
}
