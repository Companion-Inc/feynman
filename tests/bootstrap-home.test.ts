import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";

import { ensureFeynmanAgentDir } from "../src/bootstrap/home.js";

const LEGACY_KEYBINDINGS = `{
  "tui.input.newLine": [
    "ctrl+j",
    "alt+enter"
  ],
  "app.message.followUp": [
    "shift+enter"
  ]
}
`;

test("fresh installs leave keybindings.json absent so stock Pi Shift+Enter defaults apply", (t) => {
	const home = mkdtempSync(join(tmpdir(), "feynman-home-"));
	const agentDir = join(home, "agent");
	mkdirSync(agentDir);
	t.after(() => rmSync(home, { recursive: true, force: true }));

	ensureFeynmanAgentDir(home, agentDir);
	assert.equal(existsSync(join(agentDir, "keybindings.json")), false);

	const defaults = new KeybindingsManager(TUI_KEYBINDINGS);
	assert.ok(defaults.getKeys("tui.input.newLine").includes("shift+enter"));
	assert.ok(defaults.getKeys("tui.input.newLine").includes("ctrl+j"));
	assert.equal(defaults.matches("\x1b[13;2u", "tui.input.newLine"), true);
});

test("unmodified legacy bundled keybindings.json copies are removed on startup (LF, CRLF, and BOM)", (t) => {
	for (const content of [
		LEGACY_KEYBINDINGS,
		LEGACY_KEYBINDINGS.replaceAll("\n", "\r\n"),
		`\uFEFF${LEGACY_KEYBINDINGS}`,
	]) {
		const home = mkdtempSync(join(tmpdir(), "feynman-home-"));
		const agentDir = join(home, "agent");
		mkdirSync(agentDir);
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const file = join(agentDir, "keybindings.json");
		writeFileSync(file, content, "utf8");

		ensureFeynmanAgentDir(home, agentDir);
		assert.equal(existsSync(file), false);
	}
});

test("user-edited keybindings.json files are preserved untouched", (t) => {
	for (const custom of [
		JSON.stringify({ "tui.input.newLine": ["alt+enter"], "app.message.followUp": ["shift+enter"] }, null, 2),
		JSON.stringify({ "app.message.followUp": ["ctrl+enter"] }),
		"{ invalid json",
	]) {
		const home = mkdtempSync(join(tmpdir(), "feynman-home-"));
		const agentDir = join(home, "agent");
		mkdirSync(agentDir);
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const file = join(agentDir, "keybindings.json");
		writeFileSync(file, custom, "utf8");

		ensureFeynmanAgentDir(home, agentDir);
		assert.equal(readFileSync(file, "utf8"), custom);
	}
});

test("a legacy keybindings removal that fails does not stop Feynman from starting", { skip: process.platform === "win32" }, (t) => {
	const home = mkdtempSync(join(tmpdir(), "feynman-home-"));
	const agentDir = join(home, "agent");
	mkdirSync(agentDir);
	const file = join(agentDir, "keybindings.json");
	writeFileSync(file, LEGACY_KEYBINDINGS, "utf8");
	t.after(() => {
		chmodSync(agentDir, 0o755);
		rmSync(home, { recursive: true, force: true });
	});
	// Windows reports EBUSY when another Feynman start holds the file; a
	// read-only agent dir makes the unlink fail the same way here.
	chmodSync(agentDir, 0o555);
	assert.doesNotThrow(() => ensureFeynmanAgentDir(home, agentDir));
	assert.equal(existsSync(file), true);
	chmodSync(agentDir, 0o755);
	ensureFeynmanAgentDir(home, agentDir);
	assert.equal(existsSync(file), false);
});
