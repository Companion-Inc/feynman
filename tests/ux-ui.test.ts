import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";

import { installFeynmanHeader } from "../extensions/research-tools/header.js";
import { openFeynmanPicker } from "../extensions/research-tools/picker.js";
import { colorsEnabled, paint, printAlignedRow, printPanel, SAGE } from "../src/ui/terminal.js";

function captureLog(fn: () => void): string[] {
	const lines: string[] = [];
	const orig = console.log;
	console.log = (...args: unknown[]) => lines.push(args.map(String).join(" "));
	try {
		fn();
	} finally {
		console.log = orig;
	}
	return lines;
}

test("terminal helpers respect NO_COLOR / FORCE_COLOR and render rounded adaptive panels", (tCtx) => {
	const prevNoColor = process.env.NO_COLOR;
	const prevForceColor = process.env.FORCE_COLOR;
	tCtx.after(() => {
		if (prevNoColor === undefined) delete process.env.NO_COLOR;
		else process.env.NO_COLOR = prevNoColor;
		if (prevForceColor === undefined) delete process.env.FORCE_COLOR;
		else process.env.FORCE_COLOR = prevForceColor;
	});

	process.env.NO_COLOR = "1";
	process.env.FORCE_COLOR = "1";
	assert.equal(colorsEnabled(), false);
	assert.equal(paint("hello", SAGE), "hello");

	const panelLines = captureLog(() =>
		printPanel("Feynman", ["A long subtitle line that should wrap nicely instead of being cut off with ellipses in the terminal."], "v0.5.92 · EN"),
	);
	const text = panelLines.join("\n");
	assert.match(text, /╭─/);
	assert.match(text, /╰─/);
	assert.match(text, /v0\.5\.92 · EN/);
	assert.doesNotMatch(text, /\.\.\./);

	const rowLines = captureLog(() =>
		printAlignedRow("feynman search set <provider> [api-key]", "Set the web search provider cleanly.", 28),
	);
	assert.equal(rowLines.length >= 2, true);

	delete process.env.NO_COLOR;
	process.env.FORCE_COLOR = "1";
	assert.equal(colorsEnabled(), true);
	assert.match(paint("hello", SAGE), /\x1b\[/);
});

test("compact Feynman header preserves full model id and stays concise across widths", async () => {
	let factory: any;
	const pi = {
		getCommands: () => [
			{ source: "prompt", name: "deepresearch", description: "Run a thorough investigation with citations." },
			{ source: "prompt", name: "lit", description: "Run a literature review." },
			{ source: "prompt", name: "review", description: "Run an internal critique." },
			{ source: "prompt", name: "audit", description: "Compare claims against code." },
		],
		getAllTools: () => new Array(12),
	};
	const ctx = {
		mode: "tui",
		hasUI: true,
		cwd: process.cwd(),
		model: { provider: "anthropic", id: "claude-opus-5-5" },
		sessionManager: { getBranch: () => [], getSessionName: () => "", getSessionId: () => "abc12345-def6-7890" },
		ui: { setHeader: (fn: any) => { factory = fn; } },
	};
	await installFeynmanHeader(pi as any, ctx as any, {});
	const theme = { fg: (_c: string, s: string) => s, bold: (s: string) => s };
	const header = factory({ requestRender() {} }, theme);

	const lines100 = header.render(100);
	assert.match(lines100.join("\n"), /███████╗/);
	assert.match(lines100.join("\n"), /anthropic\/claude-opus-5-5/);
	assert.match(lines100.join("\n"), /abc12345/);
	assert.match(lines100.join("\n"), /\/review/);

	for (const width of [124, 121, 100, 80, 50, 15]) {
		const lines = header.render(width);
		for (const line of lines) {
			assert.ok(visibleWidth(line) <= width, `width ${width} exceeded by ${visibleWidth(line)}: ${line}`);
		}
	}
});

test("overlay picker filters items, skips headers, navigates, previews details, and supports RPC fallback", async () => {
	const theme = {
		fg: (_c: string, s: string) => s,
		bg: (_c: string, s: string) => s,
		bold: (s: string) => s,
	};
	const keybindings = {
		matches: (data: string, id: string) => {
			if (id === "tui.select.up") return matchesKey(data, Key.up);
			if (id === "tui.select.down") return matchesKey(data, Key.down);
			if (id === "tui.select.confirm") return matchesKey(data, Key.enter);
			if (id === "tui.select.cancel") return matchesKey(data, Key.escape);
			if (id === "tui.select.pageUp") return matchesKey(data, Key.pageUp);
			if (id === "tui.select.pageDown") return matchesKey(data, Key.pageDown);
			return false;
		},
	};
	let renders = 0;
	const tui = { requestRender: () => { renders += 1; } };

	const ctx = {
		mode: "tui",
		ui: {
			custom: async (factory: any, opts: any) => {
				assert.equal(opts.overlay, true);
				assert.equal(opts.blocked?.kind, "question");
				return await new Promise((resolve) => {
					const comp = factory(tui, theme, keybindings, resolve);
					const initial = comp.render(84);
					assert.match(initial.join("\n"), /Workflows/);
					assert.match(initial.join("\n"), /detail-lit/);
					for (const line of initial) {
						assert.ok(visibleWidth(line) <= 84, `picker exceeded width 84: ${visibleWidth(line)}`);
					}
					comp.handleInput("a");
					comp.handleInput("u");
					comp.handleInput("d");
					const filtered = comp.render(84).join("\n");
					assert.match(filtered, /\/audit/);
					assert.doesNotMatch(filtered, /\/lit/);
					comp.handleInput("\x7f");
					comp.handleInput("\x15");
					assert.match(comp.render(84).join("\n"), /\/lit/);
					comp.handleInput("a");
					comp.handleInput("u");
					comp.handleInput("d");
					comp.handleInput("\r");
				});
			},
			select: async () => undefined,
		},
	};

	const picked = await openFeynmanPicker(ctx as any, {
		title: "Help",
		items: [
			{ value: "/lit", label: "/lit", description: "Literature review", group: "Workflows", detail: "detail-lit" },
			{ value: "/audit", label: "/audit", description: "Code audit", group: "Workflows", detail: "detail-audit" },
		],
	});
	assert.equal(picked, "/audit");
	assert.ok(renders >= 3);

	const rpcCtx = {
		mode: "rpc",
		ui: {
			select: async (_title: string, items: string[]) => items.find((i) => i.startsWith("unset")),
		},
	};
	const rpcPicked = await openFeynmanPicker<string | null>(rpcCtx as any, {
		title: "Service tier",
		items: [
			{ value: null, label: "unset", description: "Clear override" },
			{ value: "auto", label: "auto", description: "Automatic" },
		],
	});
	assert.equal(rpcPicked, null);
});

test("feynman theme separates warnings from muted gray", () => {
	const theme = JSON.parse(readFileSync(".feynman/themes/feynman.json", "utf8")) as {
		vars: Record<string, string>;
		colors: Record<string, string>;
	};
	assert.equal(theme.colors.warning, "amber");
	assert.equal(theme.vars.amber, "#dbbc7f");
	assert.notEqual(theme.colors.warning, theme.colors.muted);
	assert.notEqual(theme.colors.warning, theme.colors.dim);
});
