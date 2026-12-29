import assert from "node:assert/strict";
import test from "node:test";

import { registerDiscoveryCommands } from "../extensions/research-tools/discovery.js";
import { registerHelpCommand } from "../extensions/research-tools/help.js";

test("Feynman help omits generic scheduler and process package commands", async () => {
	const registered = new Map<string, { handler: (_args: string[], ctx: unknown) => Promise<void> }>();
	const liveCommandNames = [
		"agents",
		"run",
		"chain",
		"parallel",
		"ps",
		"schedule-prompt",
		"search",
		"websearch",
		"hotkeys",
		"new",
		"quit",
		"exit",
	];
	const pi = {
		getCommands: () => [
			...liveCommandNames.map((name) => ({ name, description: `${name} command` })),
			...Array.from(registered, ([name, command]) => ({ name, description: `${name} command`, ...command })),
		],
		registerCommand: (name: string, command: { handler: (_args: string[], ctx: unknown) => Promise<void> }) => {
			registered.set(name, command);
		},
	};
	const selectedItems: string[][] = [];
	const ctx = {
		ui: {
			select: async (_title: string, items: string[]) => {
				selectedItems.push(items);
				return undefined;
			},
			setEditorText: () => undefined,
			notify: () => undefined,
		},
	};

	registerHelpCommand(pi as any);
	await registered.get("help")?.handler([], ctx);

	const helpItems = selectedItems[0] ?? [];
	assert.ok(helpItems.some((item) => item.startsWith("/search ")));
	assert.ok(helpItems.some((item) => item.startsWith("/websearch ")));
	assert.ok(helpItems.includes("/hotkeys — Mostra os atalhos de teclado."));
	assert.ok(helpItems.includes("--- Projeto e sessão ---"));
	assert.ok(helpItems.includes("--- Comandos dos pacotes ---"));
	assert.equal(helpItems.some((item) => item.startsWith("/ps ")), false);
	assert.equal(helpItems.some((item) => item.startsWith("/schedule-prompt ")), false);
});

test("Feynman tool browser omits generic scheduler and process package tools", async () => {
	type RegisteredCommand = {
		description?: string;
		handler: (_args: string[], ctx: unknown) => Promise<void>;
	};
	const repoRoot = "/tmp/feynman";
	const localSourceInfo = {
		source: "cli",
		path: `${repoRoot}/extensions/research-tools.ts`,
		scope: "temporary",
		origin: "top-level",
	};
	const windowsLocalSourceInfo = {
		...localSourceInfo,
		path: "C:\\feynman\\extensions\\research-tools.ts",
	};
	const packageSourceInfo = (source: string) => ({
		source,
		path: `${repoRoot}/node_modules/${source.replace(/^npm:/, "")}/dist/index.js`,
		scope: "project",
		origin: "package",
	});
	const registered = new Map<string, RegisteredCommand>();
	const pi = {
		getCommands: () => [],
		getAllTools: () => [
			{
				name: "alpha_search",
				description: "search papers",
				parameters: { properties: { query: {} } },
				sourceInfo: localSourceInfo,
			},
			{
				name: "hf_dataset_info",
				description: "inspect datasets",
				parameters: { properties: { dataset: {} } },
				sourceInfo: windowsLocalSourceInfo,
			},
			{
				name: "web_search",
				description: "web search",
				parameters: { properties: { query: {} } },
				sourceInfo: packageSourceInfo("npm:pi-web-access"),
			},
			{
				name: "document_parse",
				description: "parse documents",
				parameters: { properties: { path: {} } },
				sourceInfo: packageSourceInfo("npm:pi-docparser"),
			},
			{
				name: "subagent",
				description: "delegate research tasks",
				parameters: { properties: { agent: {}, task: {} } },
				sourceInfo: packageSourceInfo("npm:pi-subagents"),
			},
			{
				name: "subagent_workflow",
				description: "run a workflow script",
				parameters: { properties: { file: {}, async: {}, options: {} } },
				sourceInfo: packageSourceInfo("npm:pi-subagents"),
			},
			{
				name: "subagent_wait",
				description: "wait for background subagents",
				parameters: { properties: { id: {}, all: {} } },
				sourceInfo: packageSourceInfo("npm:pi-subagents"),
			},
			{
				name: "subagent_schedule",
				description: "schedule subagent runs",
				parameters: { properties: {} },
				sourceInfo: packageSourceInfo("npm:pi-subagents"),
			},
			{
				name: "schedule_prompt",
				description: "schedule a prompt",
				parameters: { properties: { prompt: {} } },
				sourceInfo: packageSourceInfo("npm:pi-schedule-prompt"),
			},
			{
				name: "process_list",
				description: "list background processes",
				parameters: { properties: {} },
				sourceInfo: packageSourceInfo("npm:pi-processes"),
			},
		],
		registerCommand: (name: string, command: RegisteredCommand) => {
			registered.set(name, command);
		},
	};
	const selectedItems: string[][] = [];
	const ctx = {
		ui: {
			select: async (_title: string, items: string[]) => {
				selectedItems.push(items);
				return undefined;
			},
			setEditorText: () => undefined,
			notify: () => undefined,
		},
	};

	registerDiscoveryCommands(pi as any);
	await registered.get("tools")?.handler([], ctx);

	const toolItems = selectedItems[0] ?? [];
	assert.ok(toolItems.some((item) => item.startsWith("alpha_search ") && item.endsWith("[extensão]")));
	assert.ok(toolItems.some((item) => item.startsWith("hf_dataset_info ") && item.endsWith("[extensão]")));
	assert.ok(toolItems.some((item) => item.startsWith("web_search — Faz uma busca na web.")));
	assert.ok(toolItems.some((item) => item.startsWith("document_parse ")));
	assert.ok(toolItems.some((item) => item.startsWith("subagent ")));
	assert.ok(toolItems.some((item) => item.startsWith("subagent_workflow ")));
	assert.ok(toolItems.some((item) => item.startsWith("subagent_wait ")));
	assert.equal(toolItems.some((item) => item.startsWith("subagent_schedule ")), false);
	assert.equal(toolItems.some((item) => item.startsWith("schedule_prompt ")), false);
	assert.equal(toolItems.some((item) => item.startsWith("process_list ")), false);
});
