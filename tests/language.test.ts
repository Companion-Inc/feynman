import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
	getAgentLanguageInstruction,
	normalizeLanguage,
	onLanguageChange,
	readConfiguredLanguage,
	resolveActiveLanguage,
	setConfiguredLanguage,
	t,
} from "../metadata/i18n.mjs";
import {
	getCliCommandSections,
	getExtensionCommandSpec,
	getWorkflowDescription,
} from "../metadata/commands.mjs";
import { applyAgentLanguageSection, registerLanguageCommand } from "../extensions/research-tools/language.js";
import { installFeynmanHeader } from "../extensions/research-tools/header.js";
import { registerHelpCommand } from "../extensions/research-tools/help.js";
import { registerDiscoveryCommands } from "../extensions/research-tools/discovery.js";
import { modelErrorHint } from "../extensions/research-tools/model-error-hint.js";
import { authMessage } from "../src/model/auth-messages.js";

test("normalizeLanguage maps supported locales and rejects unknown values", () => {
	assert.equal(normalizeLanguage("en"), "en");
	assert.equal(normalizeLanguage("en-US"), "en");
	assert.equal(normalizeLanguage("English"), "en");
	assert.equal(normalizeLanguage("pt-BR"), "pt-BR");
	assert.equal(normalizeLanguage("pt_br"), "pt-BR");
	assert.equal(normalizeLanguage("pt"), "pt-BR");
	assert.equal(normalizeLanguage("português"), "pt-BR");
	assert.equal(normalizeLanguage("fr"), undefined);
	assert.equal(normalizeLanguage(""), undefined);
});

test("language defaults to en, persists in settings.json, handles BOM, and respects FEYNMAN_LANGUAGE override", (tCtx) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-language-"));
	tCtx.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");

	assert.equal(resolveActiveLanguage({ settingsPath, env: {} }), "en");
	assert.equal(readConfiguredLanguage(settingsPath), undefined);

	const events: string[] = [];
	const unsub = onLanguageChange((lang) => events.push(lang));
	tCtx.after(unsub);

	setConfiguredLanguage(settingsPath, "pt-BR");
	assert.equal(readConfiguredLanguage(settingsPath), "pt-BR");
	assert.equal(resolveActiveLanguage({ settingsPath, env: {} }), "pt-BR");
	assert.equal(resolveActiveLanguage({ settingsPath, env: { FEYNMAN_LANGUAGE: "en" } }), "en");
	assert.deepEqual(events, ["pt-BR"]);

	writeFileSync(settingsPath, "\uFEFF" + JSON.stringify({ language: "pt-BR", theme: "feynman" }), "utf8");
	assert.equal(readConfiguredLanguage(settingsPath), "pt-BR");
	setConfiguredLanguage(settingsPath, undefined);
	assert.equal(readConfiguredLanguage(settingsPath), undefined);
	assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).theme, "feynman");

	assert.equal(t("Hello", "Olá", "en"), "Hello");
	assert.equal(t("Hello", "Olá", "pt-BR"), "Olá");
});

test("setConfiguredLanguage fails closed on invalid settings JSON", (tCtx) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-language-invalid-"));
	tCtx.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(settingsPath, "{broken", "utf8");
	assert.throws(() => setConfiguredLanguage(settingsPath, "pt-BR"), /settings|configurações/i);
	assert.equal(readFileSync(settingsPath, "utf8"), "{broken");
});

test("metadata helpers return English by default and PT-BR when requested", () => {
	assert.equal(getExtensionCommandSpec("language", "en")?.name, "language");
	assert.match(getExtensionCommandSpec("help", "pt-BR")?.description ?? "", /Mostra os comandos/);
	assert.equal(getCliCommandSections("en")[0]?.title, "Core");
	assert.equal(getCliCommandSections("pt-BR")[0]?.title, "Principais");
	assert.match(getWorkflowDescription("lit", "English fallback", "pt-BR"), /literatura/i);
	assert.equal(getWorkflowDescription("lit", "English fallback", "en"), "English fallback");
	assert.equal(authMessage("Enter API key", "en"), "Enter API key");
	assert.equal(authMessage("Enter API key", "pt-BR"), "Informe a chave de API");
	assert.match(modelErrorHint("openai", "429 quota exceeded", "en") ?? "", /rate-limiting/);
	assert.match(modelErrorHint("openai", "429 quota exceeded", "pt-BR") ?? "", /limitou/);
});

test("agent language section toggles cleanly without mutating base prompt files", () => {
	const sections: Record<string, string> = { existing: "keep" };
	applyAgentLanguageSection(sections, "pt-BR");
	assert.equal(sections.existing, "keep");
	assert.equal(sections["feynman-language"], getAgentLanguageInstruction("pt-BR"));
	assert.match(sections["feynman-language"] ?? "", /Brazilian Portuguese \(pt-BR\)/);

	applyAgentLanguageSection(sections, "en");
	assert.equal(sections.existing, "keep");
	assert.equal("feynman-language" in sections, false);
});

test("/language command switches language, updates indicators, header, /help, and /tools live", async (tCtx) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-language-cmd-"));
	tCtx.after(() => rmSync(root, { recursive: true, force: true }));
	const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
	const prevLangEnv = process.env.FEYNMAN_LANGUAGE;
	process.env.PI_CODING_AGENT_DIR = root;
	delete process.env.FEYNMAN_LANGUAGE;
	tCtx.after(() => {
		if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
		if (prevLangEnv === undefined) delete process.env.FEYNMAN_LANGUAGE;
		else process.env.FEYNMAN_LANGUAGE = prevLangEnv;
	});

	const handlers = new Map<string, Array<(...args: any[]) => any>>();
	const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void>; getArgumentCompletions?: (prefix: string) => any }>();
	const notifications: Array<{ text: string; level: string }> = [];
	const workingMessages: string[] = [];
	const thinkingLabels: string[] = [];
	let headerFactory: any;
	let renderRequests = 0;

	const pi = {
		on: (event: string, fn: (...args: any[]) => any) => {
			handlers.set(event, [...(handlers.get(event) ?? []), fn]);
		},
		registerCommand: (name: string, cmd: any) => {
			commands.set(name, cmd);
		},
		getCommands: () => [
			{ name: "lit", source: "prompt", description: "Run a literature review." },
			{ name: "help", source: "extension", description: "Help" },
			{ name: "language", source: "extension", description: "Language" },
			{ name: "hotkeys", source: "extension", description: "Show hotkeys" },
		],
		getAllTools: () => [
			{
				name: "web_search",
				description: "web search",
				parameters: { properties: { query: {} } },
				sourceInfo: { source: "npm:pi-web-access", path: "/tmp/pi-web-access/index.js" },
			},
		],
	};
	const selectedTitles: string[] = [];
	const selectedItems: string[][] = [];
	const ctx = {
		mode: "tui",
		hasUI: true,
		cwd: process.cwd(),
		model: { provider: "openai", id: "gpt-5.5" },
		sessionManager: { getBranch: () => [], getSessionName: () => "test", getSessionId: () => "session-1" },
		ui: {
			setWorkingMessage: (msg: string) => workingMessages.push(msg),
			setHiddenThinkingLabel: (msg: string) => thinkingLabels.push(msg),
			setHeader: (factory: any) => {
				headerFactory = factory;
			},
			notify: (text: string, level: string) => notifications.push({ text, level }),
			select: async (title: string, items: string[]) => {
				selectedTitles.push(title);
				selectedItems.push(items);
				return undefined;
			},
			setEditorText: () => undefined,
		},
	};

	const cache = {};
	registerLanguageCommand(pi as any);
	registerHelpCommand(pi as any);
	registerDiscoveryCommands(pi as any);
	await installFeynmanHeader(pi as any, ctx as any, cache);
	for (const fn of handlers.get("session_start") ?? []) await fn({}, ctx);

	const completions = commands.get("language")?.getArgumentCompletions?.("pt");
	assert.equal(completions?.[0]?.value, "pt-BR");

	const theme = { fg: (_c: string, text: string) => text, bold: (text: string) => text };
	const header = headerFactory({ requestRender: () => { renderRequests += 1; } }, theme);
	assert.match(header.render(100).join("\n"), /Research Workflows/);

	await commands.get("language")!.handler("pt-BR", ctx);
	assert.equal(readConfiguredLanguage(join(root, "settings.json")), "pt-BR");
	assert.equal(workingMessages.at(-1), "Processando");
	assert.equal(thinkingLabels.at(-1), "Pensando...");
	assert.equal(renderRequests >= 1, true);
	assert.match(header.render(100).join("\n"), /Fluxos de pesquisa/);
	assert.match(notifications.at(-1)?.text ?? "", /Idioma definido como Português \(Brasil\) \(pt-BR\)/);

	const sections: Record<string, string> = {};
	for (const fn of handlers.get("before_agent_start") ?? []) await fn({ systemPromptOptions: { sections } }, ctx);
	assert.match(sections["feynman-language"] ?? "", /pt-BR/);

	await commands.get("help")!.handler("", ctx);
	assert.equal(selectedTitles.at(-1), "Ajuda do Feynman");
	assert.ok(selectedItems.at(-1)?.includes("--- Projeto e sessão ---"));

	await commands.get("tools")!.handler("", ctx);
	assert.equal(selectedTitles.at(-1), "Ferramentas");
	assert.ok(selectedItems.at(-1)?.some((line) => line.includes("Faz uma busca na web.")));

	await commands.get("language")!.handler("klingon", ctx);
	assert.equal(notifications.at(-1)?.level, "error");
	assert.equal(readConfiguredLanguage(join(root, "settings.json")), "pt-BR");

	await commands.get("language")!.handler("en", ctx);
	assert.equal(readConfiguredLanguage(join(root, "settings.json")), "en");
	assert.match(header.render(100).join("\n"), /Research Workflows/);
});

test("feynman language CLI command switches help output between English and PT-BR", (tCtx) => {
	const home = mkdtempSync(join(tmpdir(), "feynman-cli-lang-"));
	tCtx.after(() => rmSync(home, { recursive: true, force: true }));
	const env: NodeJS.ProcessEnv = { ...process.env, FEYNMAN_HOME: home, FEYNMAN_TELEMETRY: "0", PI_OFFLINE: "1" };
	delete env.FEYNMAN_LANGUAGE;
	delete env.PI_CODING_AGENT_DIR;

	const run = (args: string[]) =>
		spawnSync(process.execPath, ["--import", "tsx", resolve("src/index.ts"), ...args], {
			env,
			encoding: "utf8",
		});

	const initial = run(["language"]);
	assert.equal(initial.status, 0, initial.stderr);
	assert.match(initial.stdout, /English \(en\)/);

	const helpEn = run(["help"]);
	assert.equal(helpEn.status, 0, helpEn.stderr);
	assert.match(helpEn.stdout, /Research Workflows/);

	const setPt = run(["language", "pt-BR"]);
	assert.equal(setPt.status, 0, setPt.stderr);
	assert.match(setPt.stdout, /Português \(Brasil\) \(pt-BR\)/);

	const helpPt = run(["help"]);
	assert.equal(helpPt.status, 0, helpPt.stderr);
	assert.match(helpPt.stdout, /Fluxos de pesquisa/);

	const bad = run(["language", "xx"]);
	assert.notEqual(bad.status, 0);
	assert.match(bad.stderr, /Idioma não suportado/);
});
