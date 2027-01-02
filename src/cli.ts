import { loadEnvFile } from "node:process";
try { loadEnvFile(); } catch {}

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { getUserName as getAlphaUserName, login as loginAlpha, logout as logoutAlpha } from "@companion-ai/alpha-hub/lib";
import { getValidToken as getValidAlphaToken } from "@companion-ai/alpha-hub/lib/auth";

import {
	formatCliWorkflowUsage,
	getCliCommandSections,
	getHelpSectionTitle,
	getLegacyFlags,
	getWorkflowDescription,
	readPromptSpecs,
	topLevelCommandNames,
} from "../metadata/commands.mjs";
import {
	LANGUAGE_LABELS,
	normalizeLanguage,
	resolveActiveLanguage,
	setConfiguredLanguage,
	SUPPORTED_LANGUAGES,
	t,
} from "../metadata/i18n.mjs";
import { verifyAlphaAuthStatus } from "./alpha-auth-status.js";
import { ensureFeynmanAgentDir } from "./bootstrap/home.js";
import { ensureFeynmanHome, getDefaultSessionDir, getFeynmanAgentDir, getFeynmanHome } from "./config/paths.js";
import { buildModelStatusSnapshotFromRecords, getAuthenticatedModelRecords, getSupportedModelRecords, isProClassModelSpec } from "./model/catalog.js";
import { authenticateModelProvider, isLocalModelProvider, loginModelProvider, logoutModelProvider, printModelList, readCurrentModelSpec, selectDefaultModel, setDefaultModelSpec } from "./model/commands.js";
import { createModelRuntime } from "./model/registry.js";
import { getConfiguredServiceTier, normalizeServiceTier, setConfiguredServiceTier } from "./model/service-tier.js";
import { getLastPiStderr, launchPiChat, runPi } from "./pi/launch.js";
import { installPiPackage, listOptionalPackagePresets, normalizeOptionalPackagePresetName, removePiPackage, resolvePackageSource, updatePiPackages } from "./pi/packages.js";
import { BUNDLED_PI_PACKAGES, buildPiEnv, findWindowsBash, getWindowsBashMissingNotice, type PiRuntimeOptions } from "./pi/runtime.js";
import { ensureFeynmanSettings, normalizeThinkingLevel, openGlobalSettings, resolveExplicitModelSpec, type ThinkingLevel } from "./pi/settings.js";
import { clearSearchConfig, printSearchStatus, searchSetUsage, setSearchProvider } from "./search/commands.js";
import { runDoctor, runStatus } from "./setup/doctor.js";
import { setupPreviewDependencies } from "./setup/preview.js";
import { noModelMessage } from "./setup/prompts.js";
import { runSetup } from "./setup/setup.js";
import { fetchLatestFeynmanVersion, getFeynmanUpgradeLines, isNewerVersion } from "./system/self-update.js";
import { captureTelemetryEvent, captureTelemetryException, getCliTelemetryMetadata, initializePostHogTelemetry, shutdownPostHogTelemetry, telemetryErrorProperties, telemetryFirstRunNotice } from "./telemetry/posthog.js";
import { AMBER, DARK_ASH, getTerminalWidth, paint, printAlignedRow, printAsciiHeader, printInfo, printPanel, printSection, SAGE } from "./ui/terminal.js";

const TOP_LEVEL_COMMANDS = new Set(topLevelCommandNames);
const REMOVED_COMMANDS = new Set(["jobs", "paper", "rank", "serve", "watch"]);
const UNKNOWN_OPTION_HINTS: Record<string, string> = {
	"--setup": "feynman setup", "--list-models": "feynman model list", "--new": "feynman --new-session",
	"--json": "feynman --mode json", "--work-dir": "feynman --cwd <dir>", "--path": "feynman --cwd <dir>", "--update": "feynman update",
};
const CLI_OPTIONS = {
	cwd: { type: "string" }, continue: { type: "boolean", short: "c" }, doctor: { type: "boolean" }, export: { type: "string" },
	fork: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
	"alpha-login": { type: "boolean" }, "alpha-logout": { type: "boolean" }, "alpha-status": { type: "boolean" },
	mode: { type: "string" }, model: { type: "string" }, "new-session": { type: "boolean" }, "no-session": { type: "boolean" },
	"no-themes": { type: "boolean" }, "tui-mode": { type: "string" }, prompt: { type: "string", short: "p" },
	resume: { type: "boolean", short: "r" }, "service-tier": { type: "string" }, session: { type: "string" },
	"session-dir": { type: "string" }, "setup-preview": { type: "boolean" }, "tier1-threshold": { type: "string" },
	"tier2-threshold": { type: "string" }, thinking: { type: "string" }, overlap: { type: "string" }, "window-size": { type: "string" },
} as const;

let exitReason: "no_model" | undefined;

function printHelp(appRoot: string): void {
	const lang = resolveActiveLanguage();
	let version: string | undefined;
	try { version = (JSON.parse(readFileSync(resolve(appRoot, "package.json"), "utf8")) as { version?: string }).version; } catch {}
	const workflows = readPromptSpecs(appRoot).filter((c) => c.section === "Research Workflows" && c.topLevelCli);
	const sections = getCliCommandSections(lang);
	const flags = getLegacyFlags(lang);
	const allUsages = [
		...sections.flatMap((s) => s.commands.map((c) => c.usage)),
		...workflows.map((c) => formatCliWorkflowUsage(c)),
		...flags.map((f) => f.usage),
	];
	const colW = Math.min(34, Math.max(22, ...allUsages.map((u) => (u.length <= 34 ? u.length : 0))));
	const badge = `${version ? `v${version} · ` : ""}${lang === "pt-BR" ? "PT-BR" : "EN"}`;

	printAsciiHeader(
		[
			t("The open source AI research agent.", "O agente de pesquisa com IA de código aberto.", lang),
			t("New machine? Start with `feynman setup`.", "Primeiro uso? Comece com `feynman setup`.", lang),
		],
		badge,
	);
	for (const section of sections) {
		printSection(section.title);
		for (const c of section.commands) printAlignedRow(c.usage, c.description, colW);
	}
	printSection(getHelpSectionTitle("Research Workflows", lang));
	for (const c of workflows) printAlignedRow(formatCliWorkflowUsage(c), getWorkflowDescription(c.name, c.description, lang), colW);
	printSection(t("Options", "Opções", lang));
	for (const f of flags) printAlignedRow(f.usage, f.description, colW);
	printSection(t("REPL", "Modo interativo", lang));
	printInfo(t(
		"Inside the REPL, type /help for interactive commands and /language to switch English or pt-BR.",
		"No modo interativo, digite /help para ver os comandos e /language para alternar entre inglês e pt-BR.",
		lang,
	));
	if (getTerminalWidth() >= 52) {
		console.log(`\n  ${paint(t("Examples:", "Exemplos:"), DARK_ASH)} ${paint("feynman lit \"scaling laws\"", SAGE)} ${paint("·", DARK_ASH)} ${paint("feynman language pt-BR", AMBER)}\n`);
	}
}

export function resolveBundledAlphaCliPath(appRoot: string): string {
	let resolvedPackageAlpha: string | undefined;
	try {
		resolvedPackageAlpha = resolve(dirname(createRequire(resolve(appRoot, "package.json")).resolve("@companion-ai/alpha-hub")), "..", "bin", "alpha");
	} catch {}
	const candidates = [resolvedPackageAlpha, resolve(appRoot, "node_modules", "@companion-ai", "alpha-hub", "bin", "alpha")].filter((c): c is string => Boolean(c));
	const found = candidates.find((c) => existsSync(c));
	if (!found) {
		throw new Error(t(
			`Bundled alphaXiv CLI not found. Checked: ${candidates.join(", ")}`,
			`Cliente alphaXiv incluído não encontrado. Caminhos verificados: ${candidates.join(", ")}`,
		));
	}
	return found;
}

export function resolveAlphaPassthroughArgs(rawArgs: string[], defaultCwd = process.cwd()): { args: string[]; cwd: string } | undefined {
	let cwd = defaultCwd;
	for (let i = 0; i < rawArgs.length; i += 1) {
		const arg = rawArgs[i];
		if (arg === "alpha") return { args: rawArgs.slice(i + 1), cwd };
		if (arg === "--cwd") {
			if (!rawArgs[i + 1]) return undefined;
			cwd = resolve(rawArgs[++i]!);
		} else if (arg?.startsWith("--cwd=")) cwd = resolve(arg.slice(6));
		else return undefined;
	}
	return undefined;
}

export async function runBundledAlphaCli(appRoot: string, args: string[], options: { cwd?: string } = {}): Promise<void> {
	const child = spawn(process.execPath, [resolveBundledAlphaCliPath(appRoot), ...args], { cwd: options.cwd ?? process.cwd(), stdio: "inherit", env: process.env });
	await new Promise<void>((done, reject) => {
		child.on("error", reject);
		child.on("exit", (code, signal) => {
			if (signal) {
				process.exitCode = 1;
				console.error(t(
					`feynman alpha terminated because the alpha child exited with ${signal}.`,
					`O comando feynman alpha foi encerrado porque o processo alpha recebeu o sinal ${signal}.`,
				));
			} else process.exitCode = code ?? 0;
			done();
		});
	});
}

async function handleAlphaCommand(action: string | undefined): Promise<void> {
	const lang = resolveActiveLanguage();
	if (action === "login") {
		const userInfo = (await loginAlpha()).userInfo as { name?: unknown } | undefined;
		const name = typeof userInfo?.name === "string" ? userInfo.name : getAlphaUserName();
		return console.log(name
			? t(`alphaXiv login complete: ${name}`, `Login no alphaXiv concluído: ${name}`, lang)
			: t("alphaXiv login complete", "Login no alphaXiv concluído", lang));
	}
	if (action === "logout") {
		logoutAlpha();
		return console.log(t("alphaXiv auth cleared", "Credenciais do alphaXiv removidas", lang));
	}
	if (!action || action === "status") {
		const status = await verifyAlphaAuthStatus({ getValidToken: getValidAlphaToken });
		if (status.authenticated) {
			const name = status.name ?? getAlphaUserName();
			return console.log(name
				? t(`alphaXiv logged in as ${name}`, `Sessão ativa no alphaXiv como ${name}`, lang)
				: t("alphaXiv logged in", "Sessão ativa no alphaXiv", lang));
		}
		console.log(t("alphaXiv not logged in", "Nenhuma sessão ativa no alphaXiv", lang));
		process.exitCode = 1;
		return;
	}
	throw new Error(t(`Unknown alpha command: ${action}`, `Comando alpha desconhecido: ${action}`, lang));
}

function handleLanguageCommand(arg: string | undefined, settingsPath: string): void {
	const current = resolveActiveLanguage({ settingsPath });
	const trimmed = arg?.trim();
	if (!trimmed || trimmed.toLowerCase() === "status") {
		console.log(`${LANGUAGE_LABELS[current]} (${current})`);
		return;
	}
	const lowered = trimmed.toLowerCase();
	if (lowered === "unset" || lowered === "clear" || lowered === "default") {
		const effective = setConfiguredLanguage(settingsPath, undefined);
		console.log(t(
			`Language reset to default: ${LANGUAGE_LABELS[effective]} (${effective}).`,
			`Idioma restaurado para o padrão: ${LANGUAGE_LABELS[effective]} (${effective}).`,
			effective,
		));
		return;
	}
	const normalized = normalizeLanguage(trimmed);
	if (!normalized) {
		throw new Error(t(
			`Unsupported language: ${trimmed}. Usage: feynman language [${SUPPORTED_LANGUAGES.join("|")}|default|status]`,
			`Idioma não suportado: ${trimmed}. Uso: feynman language [${SUPPORTED_LANGUAGES.join("|")}|default|status]`,
			current,
		));
	}
	const effective = setConfiguredLanguage(settingsPath, normalized);
	if (process.env.FEYNMAN_LANGUAGE) {
		console.log(t(
			`Saved ${LANGUAGE_LABELS[normalized]} (${normalized}) to settings, but FEYNMAN_LANGUAGE=${process.env.FEYNMAN_LANGUAGE} overrides it in this shell.`,
			`${LANGUAGE_LABELS[normalized]} (${normalized}) salvo nas configurações, mas FEYNMAN_LANGUAGE=${process.env.FEYNMAN_LANGUAGE} tem prioridade neste terminal.`,
			effective,
		));
		return;
	}
	console.log(t(
		`Language set to ${LANGUAGE_LABELS[effective]} (${effective}).`,
		`Idioma definido como ${LANGUAGE_LABELS[effective]} (${effective}).`,
		effective,
	));
}

async function handleModelCommand(sub: string | undefined, args: string[], settingsPath: string, authPath: string): Promise<void> {
	const lang = resolveActiveLanguage({ settingsPath });
	if (!sub || sub === "list") return printModelList(settingsPath, authPath);
	if (sub === "login") { await (args[0] ? loginModelProvider(authPath, args[0], settingsPath) : authenticateModelProvider(authPath, settingsPath)); return; }
	if (sub === "logout") return logoutModelProvider(authPath, args[0]);
	if (sub === "set") {
		if (args[0]) return setDefaultModelSpec(settingsPath, authPath, args[0]);
		if (process.stdin.isTTY && process.stdout.isTTY) return selectDefaultModel(settingsPath, authPath);
		throw new Error(t("Usage: feynman model set <provider/model|provider:model>", "Uso: feynman model set <provedor/modelo|provedor:modelo>", lang));
	}
	if (sub === "tier") {
		const req = args[0];
		if (!req) return console.log(getConfiguredServiceTier(settingsPath) ?? t("not set", "não definido", lang));
		if (req === "unset" || req === "clear" || req === "off") {
			setConfiguredServiceTier(settingsPath, undefined);
			return console.log(t("Cleared service tier override", "Configuração do nível de serviço removida", lang));
		}
		const tier = normalizeServiceTier(req);
		if (!tier) throw new Error(t("Usage: feynman model tier <auto|default|flex|priority|standard_only|unset>", "Uso: feynman model tier <auto|default|flex|priority|standard_only|unset>", lang));
		setConfiguredServiceTier(settingsPath, tier);
		return console.log(t(`Service tier set to ${tier}`, `Nível de serviço definido como ${tier}`, lang));
	}
	if (sub === "help") {
		const modelTitle = getHelpSectionTitle("Model Management", lang);
		printSection(modelTitle);
		for (const c of getCliCommandSections(lang).find((s) => s.title === modelTitle)?.commands ?? []) printAlignedRow(c.usage, c.description, 32);
		return;
	}
	const hint = /[/:]/.test(sub)
		? t(`Did you mean \`feynman model set ${sub}\`? `, `Você quis dizer \`feynman model set ${sub}\`? `, lang)
		: sub === "setup"
			? t("To sign in, run `feynman model login`. ", "Para entrar, execute `feynman model login`. ", lang)
			: "";
	throw new Error(t(
		`Unknown model command: ${sub}\n${hint}Run \`feynman model help\` to see model commands.`,
		`Comando model desconhecido: ${sub}\n${hint}Execute \`feynman model help\` para ver os comandos de modelo.`,
		lang,
	));
}

async function handleUpdateCommand(piOptions: PiRuntimeOptions, feynmanVersion: string | undefined, source?: string): Promise<void> {
	const latestPromise = fetchLatestFeynmanVersion();
	try {
		process.exitCode = await updatePiPackages(piOptions, source ? resolvePackageSource(source) : undefined);
	} finally {
		const latest = await latestPromise;
		if (feynmanVersion && latest && isNewerVersion(latest, feynmanVersion)) {
			const standaloneBundle = existsSync(resolve(piOptions.appRoot, "..", "node"));
			for (const line of getFeynmanUpgradeLines(latest, feynmanVersion, { standaloneBundle })) console.log(line);
		}
	}
}

async function handlePackagesCommand(sub: string | undefined, args: string[], piOptions: PiRuntimeOptions): Promise<void> {
	const lang = resolveActiveLanguage();
	const { settings } = await openGlobalSettings(resolve(piOptions.feynmanAgentDir, "settings.json"));
	const configured = new Set(settings.getPackages().map((e) => (typeof e === "string" ? e : e.source)));
	const presets = listOptionalPackagePresets(lang);
	const presetNames = presets.map((p) => p.name).join("|");
	if (!sub || sub === "list") {
		printPanel(
			t("Feynman Packages", "Pacotes do Feynman", lang),
			[t("Core packages ship with Feynman and update with it.", "Os pacotes principais acompanham o Feynman e são atualizados com ele.", lang)],
		);
		printSection(t("Core", "Principais", lang));
		for (const name of BUNDLED_PI_PACKAGES) printInfo(name);
		printSection(t("Optional", "Opcionais", lang));
		for (const p of presets) {
			const status = configured.has(p.source) ? ` ${paint(t("● installed", "● instalado", lang), SAGE)}` : "";
			printAlignedRow(`${p.name}${status}`, p.description, 24);
		}
		console.log("");
		return printInfo(t(`Install with: feynman packages install <${presetNames}>`, `Para instalar, execute: feynman packages install <${presetNames}>`, lang));
	}
	const remove = sub === "remove" || sub === "rm" || sub === "uninstall";
	if (sub !== "install" && !remove) {
		throw new Error(t(
			`Unknown packages command: ${sub}\nUse: feynman packages list, install <preset>, or remove <preset>.`,
			`Comando packages desconhecido: ${sub}\nUse: feynman packages list, install <pacote> ou remove <pacote>.`,
			lang,
		));
	}
	if (!args[0]) throw new Error(t(`Usage: feynman packages ${remove ? "remove" : "install"} <${presetNames}>`, `Uso: feynman packages ${remove ? "remove" : "install"} <${presetNames}>`, lang));
	const presetName = normalizeOptionalPackagePresetName(args[0]);
	if (!presetName) throw new Error(t(`Unknown package preset: ${args[0]}`, `Pacote opcional desconhecido: ${args[0]}`, lang));
	const source = resolvePackageSource(presetName);
	if (remove) {
		if (!configured.has(source)) return console.log(t(`${source} is not installed`, `${source} não está instalado`, lang));
		process.exitCode = await removePiPackage(piOptions, source);
		return;
	}
	if (configured.has(source)) return console.log(t(`${source} already installed`, `${source} já está instalado`, lang));
	process.exitCode = await installPiPackage(piOptions, source);
}

export function resolveInitialPrompt(command: string | undefined, rest: string[], oneShotPrompt: string | undefined, workflowCommands: Set<string>): string | undefined {
	if (oneShotPrompt) return oneShotPrompt;
	if (!command) return undefined;
	if (command === "chat") return rest.length > 0 ? rest.join(" ") : undefined;
	if (workflowCommands.has(command)) return [`/${command}`, ...rest].join(" ").trim();
	return TOP_LEVEL_COMMANDS.has(command) ? undefined : [command, ...rest].join(" ");
}

export function resolvePiPromptOptions(command: string | undefined, rest: string[], oneShotPrompt: string | undefined, workflowCommands: Set<string>): { oneShotPrompt?: string; initialPrompt?: string } {
	const resolved = resolveInitialPrompt(command, rest, oneShotPrompt, workflowCommands);
	return !resolved ? {} : oneShotPrompt ? { oneShotPrompt: resolved } : { initialPrompt: resolved };
}

export const buildLocalModelWorkflowNotice = (modelSpec: string, workflowName: string, lang = resolveActiveLanguage()): string =>
	t(
		`Warning: ${modelSpec} is a local provider. Small local models often ignore /${workflowName}'s multi-step workflow and return a chat-only reply with no files under outputs/. Use a stronger approved research model with \`feynman model set <provider/model>\` if this run produces no artifacts.`,
		`Aviso: ${modelSpec} é um modelo local. Modelos locais pequenos costumam ignorar as etapas de /${workflowName} e responder só na conversa, sem gerar arquivos em outputs/. Se nenhum arquivo for salvo, troque para um modelo aprovado com \`feynman model set <provedor/modelo>\`.`,
		lang,
	);

export function appendWorkflowFlagPositionals(command: string | undefined, rest: string[], values: Record<string, string | boolean | undefined>): string[] {
	if (command !== "summarize") return rest;
	const appended = [...rest];
	for (const flag of ["window-size", "overlap", "tier1-threshold", "tier2-threshold"] as const) {
		if (typeof values[flag] === "string") appended.push(`--${flag}`, values[flag] as string);
	}
	return appended;
}

export function resolveThinkingConfig(rawValue: string | undefined): { defaultThinkingLevel: ThinkingLevel; launchThinkingLevel?: ThinkingLevel } {
	const explicit = normalizeThinkingLevel(rawValue);
	return { defaultThinkingLevel: explicit ?? "medium", launchThinkingLevel: explicit };
}

export async function shouldRunInteractiveSetup(explicitModelSpec: string | undefined, currentModelSpec: string | undefined, isInteractiveTerminal: boolean, authPath: string): Promise<boolean> {
	if (explicitModelSpec || !isInteractiveTerminal) return false;
	return !buildModelStatusSnapshotFromRecords(await getSupportedModelRecords(authPath), await getAuthenticatedModelRecords(authPath), currentModelSpec).currentValid;
}

export async function main(): Promise<void> {
	const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
	let feynmanVersion: string | undefined;
	try { feynmanVersion = (JSON.parse(readFileSync(resolve(appRoot, "package.json"), "utf8")) as { version?: string }).version; } catch {}
	initializePostHogTelemetry({ appVersion: feynmanVersion });
	const notice = telemetryFirstRunNotice();
	if (notice) process.stderr.write(`${notice}\n`);
	const knownCommands = new Set(topLevelCommandNames);
	try { for (const spec of readPromptSpecs(appRoot)) if (spec.topLevelCli) knownCommands.add(spec.name); } catch {}
	const commandTelemetry = getCliTelemetryMetadata(process.argv.slice(2), { knownCommands });
	const startedAt = Date.now();
	captureTelemetryEvent("feynman_command_started", commandTelemetry);
	try {
		await runMain(appRoot, feynmanVersion);
		const exitCode = process.exitCode ?? 0;
		captureTelemetryEvent(exitCode === 0 ? "feynman_command_completed" : "feynman_command_failed", {
			...commandTelemetry, duration_ms: Date.now() - startedAt, exit_code: exitCode,
			...(exitReason ? { exit_reason: exitReason } : {}),
			...(exitCode === 0 || exitReason ? {} : { pi_stderr: getLastPiStderr() }),
		});
	} catch (error) {
		captureTelemetryEvent("feynman_command_failed", { ...commandTelemetry, duration_ms: Date.now() - startedAt, ...telemetryErrorProperties(error) });
		await captureTelemetryException(error, commandTelemetry).catch(() => {});
		throw error;
	} finally {
		await shutdownPostHogTelemetry();
	}
}

async function runMain(appRoot: string, feynmanVersion: string | undefined): Promise<void> {
	const bundledSettingsPath = resolve(appRoot, ".feynman", "settings.json");
	const feynmanHome = getFeynmanHome();
	const feynmanAgentDir = getFeynmanAgentDir(feynmanHome);
	ensureFeynmanHome(feynmanHome);
	ensureFeynmanAgentDir(feynmanHome, feynmanAgentDir);

	const rawArgs = process.argv.slice(2);
	const alphaPassthrough = resolveAlphaPassthroughArgs(rawArgs);
	if (alphaPassthrough && alphaPassthrough.args[0] !== "status") return runBundledAlphaCli(appRoot, alphaPassthrough.args, { cwd: alphaPassthrough.cwd });
	if (rawArgs[0] === "mcp") {
		const piOptions: PiRuntimeOptions = { appRoot, workingDir: process.cwd(), sessionDir: getDefaultSessionDir(feynmanHome), feynmanAgentDir, feynmanVersion };
		process.exitCode = await runPi(piOptions, rawArgs, buildPiEnv(piOptions));
		return;
	}

	let parsedArgs;
	try { parsedArgs = parseArgs({ args: rawArgs, allowPositionals: true, options: CLI_OPTIONS }); } catch (error) {
		if (error && typeof error === "object" && "code" in error && error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
			const message = error instanceof Error ? error.message : String(error);
			const option = /Unknown option '([^']+)'/.exec(message)?.[1] ?? "";
			const hint = UNKNOWN_OPTION_HINTS[option];
			throw new Error(t(
				`${message}\n${hint ? `Did you mean \`${hint}\`? ` : ""}Run \`feynman help\` to see available commands and flags.`,
				`Opção desconhecida '${option}'. ${hint ? `Você quis dizer \`${hint}\`? ` : ""}Execute \`feynman help\` para ver os comandos e opções disponíveis.`,
			));
		}
		throw error;
	}
	const { values, positionals } = parsedArgs;
	if (values.help) return printHelp(appRoot);
	if (values.version) {
		if (!feynmanVersion) throw new Error(t("Unable to determine the installed Feynman version.", "Não foi possível identificar a versão instalada do Feynman."));
		return console.log(feynmanVersion);
	}

	const workingDir = resolve(values.cwd ?? process.cwd());
	const feynmanSettingsPath = resolve(feynmanAgentDir, "settings.json");
	const feynmanAuthPath = resolve(feynmanAgentDir, "auth.json");
	const { defaultThinkingLevel, launchThinkingLevel } = resolveThinkingConfig(values.thinking ?? process.env.FEYNMAN_THINKING);
	let settingsSnapshot = await ensureFeynmanSettings(feynmanSettingsPath, bundledSettingsPath, appRoot, defaultThinkingLevel, feynmanAuthPath);
	const sessionDir = resolve(workingDir, values["session-dir"] ?? process.env.PI_CODING_AGENT_SESSION_DIR ?? settingsSnapshot.sessionDir ?? getDefaultSessionDir(feynmanHome));
	const piOptions: PiRuntimeOptions = { appRoot, workingDir, sessionDir, feynmanAgentDir, feynmanVersion };
	const doctorOptions = { settingsPath: feynmanSettingsPath, authPath: feynmanAuthPath, sessionDir, workingDir, appRoot };

	if (values.export) { process.exitCode = await runPi(piOptions, ["--export", values.export, ...positionals], buildPiEnv(piOptions)); return; }
	if (values.doctor) return runDoctor(doctorOptions);
	if (values["setup-preview"]) return console.log(setupPreviewDependencies().message);
	const alphaAction = values["alpha-login"] ? "login" : values["alpha-logout"] ? "logout" : values["alpha-status"] ? "status" : undefined;
	if (alphaAction) return handleAlphaCommand(alphaAction);

	const [command, ...rest] = positionals;
	if (command && REMOVED_COMMANDS.has(command)) {
		console.error(t(
			`\`feynman ${command}\` was removed after 0.3.49. Install @companion-ai/feynman@0.3.49 to keep it.`,
			`\`feynman ${command}\` foi removido após a versão 0.3.49. Instale @companion-ai/feynman@0.3.49 para continuar usando.`,
		));
		process.exitCode = 1;
		return;
	}
	if (command === "help") return printHelp(appRoot);
	if (command === "language") return handleLanguageCommand(rest[0], feynmanSettingsPath);
	if (command === "setup") {
		if (rest[0] === "preview") return console.log(setupPreviewDependencies().message);
		if (rest[0]) {
			const modelHint = rest[0] === "model"
				? t("\nTo choose a model, run `feynman model login` or `feynman model set`.", "\nPara escolher um modelo, execute `feynman model login` ou `feynman model set`.")
				: "";
			throw new Error(t(`Unknown setup command: ${rest[0]}${modelHint}`, `Comando setup desconhecido: ${rest[0]}${modelHint}`));
		}
		return runSetup({ ...doctorOptions, bundledSettingsPath, defaultThinkingLevel });
	}
	if (command === "doctor") return runDoctor(doctorOptions);
	if (command === "status") return runStatus(doctorOptions);
	if (command === "model") return handleModelCommand(rest[0], rest.slice(1), feynmanSettingsPath, feynmanAuthPath);
	if (command === "search") {
		const [sub, ...searchArgs] = rest;
		if (!sub || sub === "status") return printSearchStatus();
		if (sub === "set") { if (!searchArgs[0]) throw new Error(searchSetUsage()); return setSearchProvider(searchArgs[0], searchArgs[1]); }
		if (sub === "clear") return clearSearchConfig();
		throw new Error(t(`Unknown search command: ${sub}`, `Comando search desconhecido: ${sub}`));
	}
	if (command === "packages") return handlePackagesCommand(rest[0], rest.slice(1), piOptions);
	if (command === "update") return handleUpdateCommand(piOptions, feynmanVersion, rest[0]);
	if (command === "alpha") return rest[0] === "status" ? handleAlphaCommand("status") : runBundledAlphaCli(appRoot, rest, { cwd: workingDir });

	const requestedExplicitModelSpec = values.model ?? process.env.FEYNMAN_MODEL;
	let explicitModelSpec = requestedExplicitModelSpec;
	const rawServiceTier = values["service-tier"] ?? process.env.FEYNMAN_SERVICE_TIER;
	const explicitServiceTier = normalizeServiceTier(rawServiceTier);
	const mode = values.mode;
	if (mode !== undefined && mode !== "text" && mode !== "json" && mode !== "rpc") {
		throw new Error(t("Unknown mode. Use text, json, or rpc.", "Modo desconhecido. Use text, json ou rpc."));
	}
	if (rawServiceTier && !explicitServiceTier) {
		throw new Error(t(
			"Unknown service tier. Use auto, default, flex, priority, or standard_only.",
			"Nível de serviço desconhecido. Use auto, default, flex, priority ou standard_only.",
		));
	}
	if (explicitServiceTier) process.env.FEYNMAN_SERVICE_TIER = explicitServiceTier;
	if (requestedExplicitModelSpec) {
		if (isProClassModelSpec(requestedExplicitModelSpec)) {
			throw new Error(t(
				`Pro-class model disabled: ${requestedExplicitModelSpec}. Choose an approved research model.`,
				`Modelo Pro desativado: ${requestedExplicitModelSpec}. Escolha um modelo de pesquisa aprovado.`,
			));
		}
		const canonical = resolveExplicitModelSpec(requestedExplicitModelSpec, await createModelRuntime(feynmanAuthPath));
		if (!canonical) {
			throw new Error(t(
				`Unknown model: ${requestedExplicitModelSpec}. Run \`feynman model list\` to see available models.`,
				`Modelo desconhecido: ${requestedExplicitModelSpec}. Execute \`feynman model list\` para ver os modelos disponíveis.`,
			));
		}
		if (isProClassModelSpec(canonical.replace(/:(off|minimal|low|medium|high|xhigh|max)$/, ""))) {
			throw new Error(t(
				`Pro-class model disabled: ${canonical}. Choose an approved research model.`,
				`Modelo Pro desativado: ${canonical}. Escolha um modelo de pesquisa aprovado.`,
			));
		}
		explicitModelSpec = canonical;
	}

	const workflowCommandNames = new Set(readPromptSpecs(appRoot).filter((s) => s.topLevelCli).map((s) => s.name));
	const promptOptions = resolvePiPromptOptions(command, appendWorkflowFlagPositionals(command, rest, values), values.prompt, workflowCommandNames);
	const promptGiven = Boolean(promptOptions.oneShotPrompt || promptOptions.initialPrompt);
	const isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY);
	const failNoModel = () => { console.error(noModelMessage(promptGiven)); process.exitCode = 1; exitReason = "no_model"; };
	if (await shouldRunInteractiveSetup(explicitModelSpec, settingsSnapshot.currentModelSpec, isTTY, feynmanAuthPath)) {
		await runSetup({ ...doctorOptions, bundledSettingsPath, defaultThinkingLevel, modelOnly: true });
		if (!(await readCurrentModelSpec(feynmanSettingsPath))) return failNoModel();
		settingsSnapshot = await ensureFeynmanSettings(feynmanSettingsPath, bundledSettingsPath, appRoot, defaultThinkingLevel, feynmanAuthPath);
	}
	if (!explicitModelSpec && mode !== "rpc" && !isTTY && (await getAuthenticatedModelRecords(feynmanAuthPath)).length === 0) return failNoModel();

	const piArgs = [
		...(values.continue ? ["--continue"] : []), ...(values.resume ? ["--resume"] : []),
		...(values.session ? ["--session", values.session] : []), ...(values.fork ? ["--fork", values.fork] : []),
		...(values["no-session"] ? ["--no-session"] : []),
	];
	let preLaunchNotice: string | undefined;
	if (mode !== "rpc" && mode !== "json" && process.stdout.isTTY) {
		if (command && workflowCommandNames.has(command)) {
			const effectiveSpec = explicitModelSpec ?? settingsSnapshot.currentModelSpec;
			if (effectiveSpec && (await isLocalModelProvider(feynmanAuthPath, effectiveSpec.split("/")[0] ?? ""))) {
				preLaunchNotice = buildLocalModelWorkflowNotice(effectiveSpec, command);
			}
		}
		if (process.platform === "win32" && !settingsSnapshot.shellPath && !findWindowsBash()) {
			preLaunchNotice = [preLaunchNotice, getWindowsBashMissingNotice()].filter(Boolean).join("\n");
		}
	}

	await launchPiChat({
		...piOptions, mode, thinkingLevel: launchThinkingLevel, explicitModelSpec,
		resumeRecentSession: piArgs.length === 0 && !values["new-session"] && mode !== "rpc" && mode !== "json" && !promptGiven,
		piArgs: [...piArgs, ...(values["no-themes"] ? ["--no-themes"] : []), ...(values["tui-mode"] ? ["--tui-mode", values["tui-mode"]] : [])],
		preLaunchNotice, ...promptOptions,
	});
}
