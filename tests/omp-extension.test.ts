import assert from "node:assert/strict";
import test from "node:test";

import type { ExtensionCommandContext, RegisteredCommand } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { buildFeynmanBanner } from "../extensions/research-tools/banner.js";
import { registerHelpCommand } from "../extensions/research-tools/help.js";

const workflows = [
	{ name: "/lit", description: "Conduct a literature review." },
	{ name: "/deepresearch", description: "Run a verified research investigation." },
];

test("the OMP widget fits short terminals and keeps both research workflows visible", async () => {
	const ctx = {
		cwd: process.cwd(),
		model: { provider: "test", id: "offline" },
		sessionManager: {
			getBranch: () => [],
			getSessionName: () => "test",
			getSessionId: () => "session-1",
		},
	};
	const theme = {
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
	};
	const render = await buildFeynmanBanner(ctx, {}, workflows, 5, 6, { truncateToWidth, visibleWidth });
	const compact = render(theme, 80, 24);
	assert.equal(compact.length, 2);
	assert.match(compact[0]!, /Feynman v/);
	assert.match(compact[1]!, /\/lit · \/deepresearch/);
	assert.ok(compact.every((line) => visibleWidth(line) <= 80));
	const full = render(theme, 112, 45);
	assert.ok(full.some((line) => line.includes("Research Workflows")));
	assert.ok(full.length <= 45 - 12);
	assert.ok(full.every((line) => visibleWidth(line) <= 112));
});

test("OMP help includes file workflows absent from the extension command inventory", async () => {
	const commands = new Map<string, RegisteredCommand["handler"]>();
	registerHelpCommand({
		getCommands: () => [],
		registerCommand: (name, command) => { commands.set(name, command.handler); },
	}, {
		commandNames: { help: "feynman-help", tools: "feynman-tools" },
		filePrompts: workflows.map(({ name, description }) => ({
			name: name.slice(1), description, args: "<topic>", section: "Research Workflows", topLevelCli: false,
		})),
	});
	let suggestions: string[] = [];
	let prefilled: string | undefined;
	const ctx = {
		ui: {
			select: async (_title: string, items: string[]) => {
				suggestions = items;
				return items.find((item) => item.startsWith("/lit "));
			},
			setEditorText: (text: string) => { prefilled = text; },
			notify: () => {},
		},
	} as unknown as ExtensionCommandContext;
	assert.deepEqual([...commands.keys()], ["feynman-help"]);
	await commands.get("feynman-help")!("", ctx);
	assert.ok(suggestions.some((item) => item.startsWith("/deepresearch <topic>")));
	assert.equal(prefilled, "/lit <topic>");
});
