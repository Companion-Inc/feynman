import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { getBootstrapStatePath } from "../config/paths.js";

type LegacyBootstrapState = {
	files?: Record<string, { lastAppliedTargetHash?: string }>;
};

const LEGACY_SYNCED_SCOPES: Record<string, string> = { themes: "themes", agents: "agents", skills: "skills" };

// Feynman 0.3.6-0.5.91 copied a bundled keybindings.json that moved Shift+Enter
// from newline to follow-up, overriding Pi's own defaults (Shift+Enter / Ctrl+J
// for newlines; Alt+Enter, or Ctrl+Q on Windows/WSL, for follow-ups). Remove
// unmodified legacy copies so existing installs inherit stock Pi defaults while
// leaving any user-edited keybindings.json untouched.
const LEGACY_BUNDLED_KEYBINDINGS = JSON.stringify(
	{
		"tui.input.newLine": ["ctrl+j", "alt+enter"],
		"app.message.followUp": ["shift+enter"],
	},
	null,
	2,
);

// Feynman <= 0.4.0 copied its themes, agents, and skills into the agent dir on
// every launch. They now load from the Feynman Pi package, so remove the copies
// the user never edited; edited copies stay and keep overriding the package.
function removeLegacySyncedAssets(home: string, agentDir: string): void {
	const statePath = getBootstrapStatePath(home);
	if (!existsSync(statePath)) return;
	let state: LegacyBootstrapState = {};
	try {
		state = JSON.parse(readFileSync(statePath, "utf8")) as LegacyBootstrapState;
	} catch {
		// Unreadable state: leave every copy in place.
	}
	for (const [key, record] of Object.entries(state.files ?? {})) {
		const [scope, ...rest] = key.split(":");
		const targetDir = scope ? LEGACY_SYNCED_SCOPES[scope] : undefined;
		if (!targetDir || rest.length === 0 || !record.lastAppliedTargetHash) continue;
		const targetPath = resolve(agentDir, targetDir, rest.join(":"));
		if (!existsSync(targetPath)) continue;
		const hash = createHash("sha256").update(readFileSync(targetPath, "utf8")).digest("hex");
		if (hash === record.lastAppliedTargetHash) rmSync(targetPath, { force: true });
	}
	rmSync(statePath, { force: true });
}

function removeLegacyBundledKeybindings(agentDir: string): void {
	const keybindingsPath = resolve(agentDir, "keybindings.json");
	if (!existsSync(keybindingsPath)) return;
	try {
		const normalized = readFileSync(keybindingsPath, "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").trim();
		if (normalized === LEGACY_BUNDLED_KEYBINDINGS) {
			rmSync(keybindingsPath, { force: true });
		}
	} catch {
		// Another Feynman start may hold the file (Windows reports EBUSY) or the
		// directory may be read-only. Never stop Feynman from starting.
	}
}

export function ensureFeynmanAgentDir(home: string, agentDir: string): void {
	removeLegacySyncedAssets(home, agentDir);
	// pi-web-access reads web-search.json from PI_CODING_AGENT_DIR.
	const legacyWebSearchPath = resolve(home, "web-search.json");
	const webSearchPath = resolve(agentDir, "web-search.json");
	if (existsSync(legacyWebSearchPath) && !existsSync(webSearchPath)) {
		renameSync(legacyWebSearchPath, webSearchPath);
	}
	removeLegacyBundledKeybindings(agentDir);
}
