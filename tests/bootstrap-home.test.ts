import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ensureFeynmanAgentDir } from "../src/bootstrap/home.js";

test("fresh installs use Shift+Enter for newlines and keep existing keybindings on restart", (t) => {
	const home = mkdtempSync(join(tmpdir(), "feynman-home-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const agentDir = join(home, "agent");
	mkdirSync(agentDir);
	const file = join(agentDir, "keybindings.json");

	ensureFeynmanAgentDir(process.cwd(), home, agentDir);
	const bindings = JSON.parse(readFileSync(file, "utf8"));
	assert.ok(bindings["tui.input.newLine"].includes("shift+enter"));
	assert.deepEqual(bindings["app.message.followUp"], ["ctrl+enter"]);

	const custom = JSON.stringify({ "app.message.followUp": ["shift+enter"] });
	writeFileSync(file, custom);
	ensureFeynmanAgentDir(process.cwd(), home, agentDir);
	assert.equal(readFileSync(file, "utf8"), custom);
});

test("a keybindings copy that fails does not stop Feynman from starting", { skip: process.platform === "win32" }, (t) => {
	const home = mkdtempSync(join(tmpdir(), "feynman-home-"));
	const agentDir = join(home, "agent");
	mkdirSync(agentDir);
	t.after(() => {
		chmodSync(agentDir, 0o755);
		rmSync(home, { recursive: true, force: true });
	});
	// Windows reports EBUSY when another Feynman start holds the file; a
	// read-only agent dir makes the copy fail the same way here.
	chmodSync(agentDir, 0o555);
	assert.doesNotThrow(() => ensureFeynmanAgentDir(process.cwd(), home, agentDir));
	chmodSync(agentDir, 0o755);
	ensureFeynmanAgentDir(process.cwd(), home, agentDir);
	assert.ok(existsSync(join(agentDir, "keybindings.json")));
});
