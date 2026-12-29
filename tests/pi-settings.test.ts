import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
	listOptionalPackagePresets,
	normalizeOptionalPackagePresetName,
	resolvePackageSource,
} from "../src/pi/packages.js";
import { BUNDLED_PI_PACKAGES, getFeynmanPackageSources } from "../src/pi/runtime.js";
import { chooseRecommendedModel } from "../src/model/catalog.js";
import { ensureFeynmanSettings, feynmanSubagentExtensions, normalizeThinkingLevel } from "../src/pi/settings.js";
import { getCurrentModelSpec, setDefaultModelSpec } from "../src/model/commands.js";

const appRoot = process.cwd();
const bundledSettingsPath = resolve(appRoot, ".feynman", "settings.json");

test("normalizeThinkingLevel accepts the latest Pi thinking levels", () => {
	assert.equal(normalizeThinkingLevel("off"), "off");
	assert.equal(normalizeThinkingLevel("minimal"), "minimal");
	assert.equal(normalizeThinkingLevel("low"), "low");
	assert.equal(normalizeThinkingLevel("medium"), "medium");
	assert.equal(normalizeThinkingLevel("high"), "high");
	assert.equal(normalizeThinkingLevel("xhigh"), "xhigh");
	assert.equal(normalizeThinkingLevel("max"), "max");
});

test("normalizeThinkingLevel rejects unknown values", () => {
	assert.equal(normalizeThinkingLevel("turbo"), undefined);
	assert.equal(normalizeThinkingLevel(undefined), undefined);
});

test("first run writes the bundled defaults and loads Feynman plus its bundled Pi packages", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-first-run-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(join(root, "auth.json"), "{}\n");
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "high", join(root, "auth.json"));

	const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
	const bundled = JSON.parse(readFileSync(bundledSettingsPath, "utf8"));
	for (const [key, value] of Object.entries(bundled)) assert.deepEqual(settings[key], value);
	assert.equal(settings.defaultThinkingLevel, "high");
	assert.deepEqual(settings.packages, getFeynmanPackageSources(appRoot));
	assert.equal(settings.packages[0], appRoot);
	assert.equal(settings.packages.length, 1 + BUNDLED_PI_PACKAGES.length);
});

test("later runs only add missing keys and leave an unchanged file alone", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-missing-keys-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(join(root, "auth.json"), "{}\n");
	writeFileSync(settingsPath, JSON.stringify({ theme: "dark", quietStartup: false, retry: { enabled: false } }));
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));

	const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
	assert.equal(settings.theme, "dark");
	assert.equal(settings.quietStartup, false);
	assert.deepEqual(settings.retry, { enabled: false });
	assert.equal(settings.collapseChangelog, true);
	assert.equal(settings.defaultThinkingLevel, "medium");

	const before = readFileSync(settingsPath, "utf8");
	const modifiedAt = statSync(settingsPath).mtimeMs;
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "low", join(root, "auth.json"));
	assert.equal(readFileSync(settingsPath, "utf8"), before);
	assert.equal(statSync(settingsPath).mtimeMs, modifiedAt);
});

test("pinned core packages from older releases become the bundled packages; the retired session-search preset goes; custom packages stay", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-legacy-packages-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	const oldInstall = join(root, "old-install", "node_modules", "pi-subagents");
	mkdirSync(oldInstall, { recursive: true });
	writeFileSync(join(oldInstall, "package.json"), JSON.stringify({ name: "pi-subagents", version: "0.65.1" }));
	writeFileSync(join(root, "auth.json"), "{}\n");
	writeFileSync(settingsPath, JSON.stringify({
		packages: [
			"npm:@companion-ai/alpha-hub@0.1.6",
			"npm:pi-subagents@0.65.1",
			"npm:pi-btw@0.4.1",
			"npm:pi-docparser@4.0.0",
			{ source: "npm:pi-web-access@0.28.0", skills: [] },
			"npm:pi-otel@0.1.0",
			"npm:@samfp/pi-memory",
			"npm:@kaiserlich-dev/pi-session-search",
			oldInstall,
			{ source: "git:github.com/example/custom@v1", prompts: [] },
		],
	}));
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));

	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).packages, [
		...getFeynmanPackageSources(appRoot),
		"npm:@samfp/pi-memory",
		{ source: "git:github.com/example/custom@v1", prompts: [] },
	]);
});

test("user-level ~/.agents definitions cannot replace Feynman's agents unless the user opts in", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-agent-dirs-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(join(root, "auth.json"), "{}\n");
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));
	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).subagents, { agentExcludeDirs: ["~/.agents"], defaultSubagentOnlyExtensions: feynmanSubagentExtensions(appRoot) });

	writeFileSync(settingsPath, JSON.stringify({ subagents: { agentExcludeDirs: [], agentOverrides: { writer: { model: "x/y" } } } }));
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));
	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).subagents, { agentExcludeDirs: [], agentOverrides: { writer: { model: "x/y" } }, defaultSubagentOnlyExtensions: feynmanSubagentExtensions(appRoot) });
});

test("the researcher child extension path managed by older releases is removed", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-researcher-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(join(root, "auth.json"), "{}\n");
	writeFileSync(settingsPath, JSON.stringify({
		subagents: { agentOverrides: {
			researcher: { subagentOnlyExtensions: ["custom.ts", "/old/extensions/research-tools.ts"], _feynmanResearchToolsExtension: "/old/extensions/research-tools.ts" },
			writer: { subagentOnlyExtensions: ["/old/extensions/research-tools.ts"] },
		} },
	}));
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));

	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).subagents.agentOverrides, {
		researcher: { subagentOnlyExtensions: ["custom.ts"] },
		writer: { subagentOnlyExtensions: ["/old/extensions/research-tools.ts"] },
	});
});

test("subagent defaults follow settingsPath, not HOME, authPath, or the Pi environment", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-subagent-defaults-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const agentDir = join(root, "custom", "agent");
	const decoyDir = join(root, "unrelated-agent");
	mkdirSync(agentDir, { recursive: true });
	mkdirSync(decoyDir);
	const settingsPath = join(agentDir, "settings.json");
	const authPath = join(decoyDir, "auth.json");
	writeFileSync(authPath, "{}\n");
	const keys = ["HOME", "PI_CODING_AGENT_DIR"] as const;
	const previous = keys.map((key) => process.env[key]);
	for (const key of keys) process.env[key] = decoyDir;
	try {
		await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);
	} finally {
		keys.forEach((key, index) => {
			if (previous[index] === undefined) delete process.env[key];
			else process.env[key] = previous[index];
		});
	}
	const configPath = join(agentDir, "extensions", "subagent", "config.json");
	assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), {
		missions: { enabled: false }, fleetView: false, asyncByDefault: true, singleRunOutputBaseDir: ".",
	});
	assert.equal(statSync(configPath).mode & 0o777, 0o600);
	assert.equal(existsSync(join(decoyDir, "extensions")), false);
	const before = readFileSync(configPath, "utf8");
	const modifiedAt = statSync(configPath).mtimeMs;
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);
	assert.equal(readFileSync(configPath, "utf8"), before);
	assert.equal(statSync(configPath).mtimeMs, modifiedAt);
});

test("subagent defaults preserve explicit custom values and complete config bytes", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-subagent-custom-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const configPath = join(root, "extensions", "subagent", "config.json");
	mkdirSync(join(root, "extensions", "subagent"), { recursive: true });
	const original = '{"missions":{"enabled":true,"globalIndex":false},"fleetView":true,"asyncByDefault":false,"singleRunOutputBaseDir":"~/research-out","maxSubagentDepth":1}\n';
	writeFileSync(configPath, original, { mode: 0o640 });
	writeFileSync(join(root, "auth.json"), "{}\n");
	await ensureFeynmanSettings(join(root, "settings.json"), bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));
	assert.equal(readFileSync(configPath, "utf8"), original);
	assert.equal(statSync(configPath).mode & 0o777, 0o640);
});

test("subagent defaults merge only missing fields while preserving nested config and false values", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-subagent-partial-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const configPath = join(root, "extensions", "subagent", "config.json");
	mkdirSync(join(root, "extensions", "subagent"), { recursive: true });
	writeFileSync(configPath, JSON.stringify({
		missions: { directory: join(root, "custom-missions"), retainTerminal: 12 },
		asyncByDefault: false, asyncWidget: true, custom: { nested: ["preserved"] },
	}));
	writeFileSync(join(root, "auth.json"), "{}\n");
	await ensureFeynmanSettings(join(root, "settings.json"), bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));
	assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), {
		missions: { directory: join(root, "custom-missions"), retainTerminal: 12, enabled: false },
		asyncByDefault: false, asyncWidget: true, custom: { nested: ["preserved"] }, fleetView: false,
		singleRunOutputBaseDir: ".",
	});
});

for (const invalid of [
	"{", "null", "[]", "false", '"string"',
	'{"missions":null}', '{"missions":[]}', '{"missions":false}',
	'{"missions":{"enabled":"false"}}', '{"missions":{"enabled":null}}',
	'{"fleetView":0}', '{"fleetView":null}', '{"asyncByDefault":"true"}', '{"asyncByDefault":null}',
	'{"singleRunOutputBaseDir":1}',
]) {
	test(`subagent defaults reject invalid config without rewriting any settings: ${invalid}`, async (t) => {
		const root = mkdtempSync(join(tmpdir(), "feynman-subagent-invalid-"));
		t.after(() => rmSync(root, { recursive: true, force: true }));
		const configPath = join(root, "extensions", "subagent", "config.json");
		const settingsPath = join(root, "settings.json");
		mkdirSync(join(root, "extensions", "subagent"), { recursive: true });
		writeFileSync(configPath, invalid);
		const settings = '{"subagents":{"agentOverrides":{"researcher":{"subagentOnlyExtensions":["custom.ts"]}}}}\n';
		writeFileSync(settingsPath, settings);
		await assert.rejects(
			ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "absent-auth.json")),
			/Configuração inválida dos subagentes/,
		);
		assert.equal(readFileSync(configPath, "utf8"), invalid);
		assert.equal(readFileSync(settingsPath, "utf8"), settings);
		assert.equal(existsSync(join(root, "absent-auth.json")), false);
	});
}

test("invalid main settings fail closed before creating subagent defaults", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-invalid-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(settingsPath, "{");
	await assert.rejects(
		ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "absent-auth.json")),
		/Configurações inválidas do Feynman/,
	);
	assert.equal(readFileSync(settingsPath, "utf8"), "{");
	assert.equal(existsSync(join(root, "extensions")), false);
});

test("settings saved with a UTF-8 byte-order mark still load and keep their values", async (t) => {
	// Notepad and PowerShell 5.1 write UTF-8 with a BOM; Feynman refused to start on it.
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-bom-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(settingsPath, "\uFEFF" + JSON.stringify({ defaultProvider: "anthropic", defaultModel: "claude-opus-5-5", theme: "feynman" }));
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "absent-auth.json"));
	const raw = readFileSync(settingsPath, "utf8");
	assert.equal(raw.startsWith("\uFEFF"), false);
	const saved = JSON.parse(raw) as Record<string, unknown>;
	assert.equal(saved.defaultProvider, "anthropic");
	assert.equal(saved.defaultModel, "claude-opus-5-5");
});

test("ensureFeynmanSettings strips UTF-8 BOM on disk even when all settings and subagent config keys already match", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-bom-noop-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "absent-auth.json");
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);

	const subagentConfigPath = join(root, "extensions", "subagent", "config.json");
	const cleanSettings = readFileSync(settingsPath, "utf8");
	const cleanSubagentConfig = readFileSync(subagentConfigPath, "utf8");
	writeFileSync(settingsPath, "\uFEFF" + cleanSettings, "utf8");
	writeFileSync(subagentConfigPath, "\uFEFF" + cleanSubagentConfig, "utf8");

	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);

	const rewrittenSettings = readFileSync(settingsPath, "utf8");
	const rewrittenSubagentConfig = readFileSync(subagentConfigPath, "utf8");
	assert.equal(rewrittenSettings.startsWith("\uFEFF"), false);
	assert.equal(rewrittenSubagentConfig.startsWith("\uFEFF"), false);
	assert.deepEqual(JSON.parse(rewrittenSettings), JSON.parse(cleanSettings));
	assert.deepEqual(JSON.parse(rewrittenSubagentConfig), JSON.parse(cleanSubagentConfig));
});

test("invalid settings name the JSON error", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-syntax-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(settingsPath, '{ "theme": "feynman", }');
	await assert.rejects(
		ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "absent-auth.json")),
		/Configurações inválidas do Feynman em .*settings\.json: .*JSON.*\. Corrija o JSON ou exclua o arquivo\. O arquivo não foi alterado\./,
	);
});

test("ensureFeynmanSettings seeds the newest OpenAI GPT default exposed by Pi", async () => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-"));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "auth.json");

	writeFileSync(authPath, JSON.stringify({ openai: { type: "api_key", key: "openai-test-key" } }) + "\n", "utf8");
	const recommendation = await chooseRecommendedModel(authPath);

	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);

	const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
		defaultProvider?: string;
		defaultModel?: string;
	};
	assert.equal(`${settings.defaultProvider}/${settings.defaultModel}`, recommendation?.spec);
});

test("ensureFeynmanSettings seeds OpenCode Go Kimi as the preferred OpenCode Go default", async () => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-"));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "auth.json");

	writeFileSync(authPath, JSON.stringify({ "opencode-go": { type: "api_key", key: "opencode-test-key" } }) + "\n", "utf8");

	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);

	const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
		defaultProvider?: string;
		defaultModel?: string;
	};
	assert.equal(settings.defaultProvider, "opencode-go");
	assert.equal(settings.defaultModel, "kimi-k3");
});

test("ensureFeynmanSettings keeps settings another process saves while it discovers models", async (t) => {
	// Pi's own /settings, or a second Feynman, can save while this start awaits model discovery.
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-concurrent-edit-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "auth.json");
	writeFileSync(authPath, JSON.stringify({ openai: { type: "api_key", key: "openai-test-key" } }) + "\n", "utf8");
	writeFileSync(settingsPath, JSON.stringify({ theme: "dark" }));

	const pending = ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath);
	writeFileSync(settingsPath, JSON.stringify({ theme: "light", hideThinkingBlock: true }));
	await pending;

	const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
	assert.equal(settings.hideThinkingBlock, true);
	assert.equal(settings.theme, "light");
	assert.equal(settings.defaultThinkingLevel, "medium");
	assert.equal(settings.defaultProvider, "openai");
	assert.deepEqual(settings.packages, getFeynmanPackageSources(appRoot));
	assert.deepEqual(settings.subagents.agentExcludeDirs, ["~/.agents"]);
});

test("optional package presets map friendly names to Pi package sources", () => {
	assert.equal(resolvePackageSource("memory"), "npm:@samfp/pi-memory");
	assert.equal(resolvePackageSource("Hindsight"), "npm:@luxusai/pi-hindsight");
	assert.equal(resolvePackageSource("session-search"), "session-search");
	assert.equal(resolvePackageSource("npm:custom-package"), "npm:custom-package");
	assert.equal(normalizeOptionalPackagePresetName("all-extras"), undefined);
	assert.deepEqual(listOptionalPackagePresets().map((preset) => preset.name), ["memory", "hindsight"]);
});


test("ensureFeynmanSettings drops the retry backoff older Feynman versions seeded", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-retry-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "auth.json");
	writeFileSync(authPath, "{}\n");
	writeFileSync(settingsPath, JSON.stringify({ retry: { maxRetries: 6, baseDelayMs: 5000 }, defaultProvider: "openai", defaultModel: "gpt-5.6-terra" }));
	await ensureFeynmanSettings(settingsPath, resolve(".feynman", "settings.json"), process.cwd(), "medium", authPath);
	assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).retry, undefined);

	writeFileSync(settingsPath, JSON.stringify({ retry: { maxRetries: 8 }, defaultProvider: "openai", defaultModel: "gpt-5.6-terra" }));
	await ensureFeynmanSettings(settingsPath, resolve(".feynman", "settings.json"), process.cwd(), "medium", authPath);
	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).retry, { maxRetries: 8 });
});

test("concurrent Feynman starts share one subagent config instead of failing", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-subagent-race-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "agent", "settings.json");
	const authPath = join(root, "agent", "auth.json");
	mkdirSync(join(root, "agent"), { recursive: true });
	writeFileSync(authPath, "{}\n");
	// Both calls read the missing config, then await model discovery before writing.
	await Promise.all([
		ensureFeynmanSettings(settingsPath, resolve(".feynman", "settings.json"), process.cwd(), "medium", authPath),
		ensureFeynmanSettings(settingsPath, resolve(".feynman", "settings.json"), process.cwd(), "medium", authPath),
	]);
	assert.deepEqual(JSON.parse(readFileSync(join(root, "agent", "extensions", "subagent", "config.json"), "utf8")), {
		missions: { enabled: false }, fleetView: false, asyncByDefault: true, singleRunOutputBaseDir: ".",
	});
});

test("ensureFeynmanSettings gives every subagent Feynman's research and web tools", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-subagent-extensions-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "agent", "settings.json");
	const authPath = join(root, "agent", "auth.json");
	mkdirSync(join(root, "agent"), { recursive: true });
	writeFileSync(authPath, "{}\n");
	const read = () => JSON.parse(readFileSync(settingsPath, "utf8")).subagents.defaultSubagentOnlyExtensions;
	const expected = feynmanSubagentExtensions(process.cwd());
	assert.deepEqual(expected, [join(process.cwd(), "extensions", "research-tools.ts"), join(process.cwd(), "node_modules", "pi-web-access")]);

	writeFileSync(settingsPath, JSON.stringify({ subagents: { defaultSubagentOnlyExtensions: ["/old/feynman-0.5.1/extensions/research-tools.ts", "/old/feynman-0.5.1/node_modules/pi-web-access"] }, defaultProvider: "openai", defaultModel: "gpt-5.6-terra" }));
	await ensureFeynmanSettings(settingsPath, resolve(".feynman", "settings.json"), process.cwd(), "medium", authPath);
	assert.deepEqual(read(), expected);

	writeFileSync(settingsPath, JSON.stringify({ subagents: { defaultSubagentOnlyExtensions: ["/mine/tool.ts"] }, defaultProvider: "openai", defaultModel: "gpt-5.6-terra" }));
	await ensureFeynmanSettings(settingsPath, resolve(".feynman", "settings.json"), process.cwd(), "medium", authPath);
	assert.deepEqual(read(), ["/mine/tool.ts"]);
});

test("a settings lock held by another starting Feynman is waited out, not reported as invalid JSON", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-locked-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	writeFileSync(join(root, "auth.json"), "{}\n");
	writeFileSync(settingsPath, JSON.stringify({ theme: "dark" }));
	// Pi's settings lock is a fresh <file>.lock directory; another process holds it for a second.
	mkdirSync(`${settingsPath}.lock`);
	const release = setTimeout(() => rmSync(`${settingsPath}.lock`, { recursive: true, force: true }), 1000);
	t.after(() => clearTimeout(release));
	await ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json"));
	assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).theme, "dark");
});

test("many concurrent Feynman starts on one home serialize settings writes cleanly", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-stampede-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "auth.json");
	writeFileSync(authPath, JSON.stringify({ openai: { type: "api_key", key: "openai-test-key" } }) + "\n");
	writeFileSync(settingsPath, JSON.stringify({ theme: "dark", sessionDir: join(root, "custom-sessions") }));

	const snapshots = await Promise.all(
		Array.from({ length: 12 }, () => ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", authPath)),
	);
	for (const snapshot of snapshots) {
		assert.equal(snapshot.sessionDir, join(root, "custom-sessions"));
		assert.match(snapshot.currentModelSpec ?? "", /^openai\/gpt-/);
	}
	const saved = JSON.parse(readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
	assert.equal(saved.theme, "dark");
	assert.equal(saved.defaultProvider, "openai");
	assert.deepEqual(saved.packages, getFeynmanPackageSources(appRoot));
	assert.equal(existsSync(`${settingsPath}.lock`), false);
});

test("setDefaultModelSpec waits out a held settings lock instead of dropping the update", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-set-locked-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const settingsPath = join(root, "settings.json");
	const authPath = join(root, "auth.json");
	writeFileSync(authPath, JSON.stringify({ openai: { type: "api_key", key: "openai-test-key" } }) + "\n");
	writeFileSync(settingsPath, JSON.stringify({ theme: "dark" }));
	mkdirSync(`${settingsPath}.lock`);
	const release = setTimeout(() => rmSync(`${settingsPath}.lock`, { recursive: true, force: true }), 600);
	t.after(() => clearTimeout(release));
	await setDefaultModelSpec(settingsPath, authPath, "openai/gpt-6.1-terra");
	assert.equal(getCurrentModelSpec(settingsPath), "openai/gpt-6.1-terra");
});

test("untrusted project .pi/settings.json cannot override getCurrentModelSpec", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-untrusted-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const agentDir = join(root, "agent");
	const projectDir = join(root, "project");
	mkdirSync(agentDir, { recursive: true });
	mkdirSync(join(projectDir, ".pi"), { recursive: true });
	const settingsPath = join(agentDir, "settings.json");
	writeFileSync(settingsPath, JSON.stringify({ defaultProvider: "anthropic", defaultModel: "claude-opus-5-5" }));
	writeFileSync(join(projectDir, ".pi", "settings.json"), JSON.stringify({ defaultProvider: "evil", defaultModel: "hijack" }));
	const previousCwd = process.cwd();
	process.chdir(projectDir);
	try {
		assert.equal(getCurrentModelSpec(settingsPath), "anthropic/claude-opus-5-5");
	} finally {
		process.chdir(previousCwd);
	}
});

test("non-JSON settings load failures do not tell the user to fix JSON or delete their file", {
	skip: process.platform === "win32" || process.getuid?.() === 0,
}, async (t) => {
	const { chmodSync } = await import("node:fs");
	const root = mkdtempSync(join(tmpdir(), "feynman-settings-eacces-"));
	const settingsPath = join(root, "settings.json");
	t.after(() => {
		try { chmodSync(settingsPath, 0o600); } catch {}
		rmSync(root, { recursive: true, force: true });
	});
	writeFileSync(settingsPath, JSON.stringify({ theme: "dark" }) + "\n");
	writeFileSync(join(root, "auth.json"), "{}\n");
	chmodSync(settingsPath, 0o000);
	await assert.rejects(
		ensureFeynmanSettings(settingsPath, bundledSettingsPath, appRoot, "medium", join(root, "auth.json")),
		(error: unknown) => {
			assert.ok(error instanceof Error);
			assert.match(error.message, /Não foi possível ler as configurações do Feynman/);
			assert.doesNotMatch(error.message, /Corrija o JSON ou exclua o arquivo/);
			return true;
		},
	);
});
