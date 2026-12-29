import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerServiceTierControls } from "../extensions/research-tools/service-tier.js";
import {
	getConfiguredServiceTier,
	normalizeServiceTier,
	resolveProviderServiceTier,
	setConfiguredServiceTier,
} from "../src/model/service-tier.js";

test("normalizeServiceTier accepts supported values only", () => {
	assert.equal(normalizeServiceTier("priority"), "priority");
	assert.equal(normalizeServiceTier("standard_only"), "standard_only");
	assert.equal(normalizeServiceTier("FAST"), undefined);
	assert.equal(normalizeServiceTier(undefined), undefined);
});

test("setConfiguredServiceTier persists and clears settings.json values", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "feynman-service-tier-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const settingsPath = join(dir, "settings.json");

	setConfiguredServiceTier(settingsPath, "priority");
	assert.equal(getConfiguredServiceTier(settingsPath), "priority");

	const persisted = JSON.parse(readFileSync(settingsPath, "utf8")) as { serviceTier?: string };
	assert.equal(persisted.serviceTier, "priority");

	setConfiguredServiceTier(settingsPath, undefined);
	assert.equal(getConfiguredServiceTier(settingsPath), undefined);
});

test("setConfiguredServiceTier preserves keys from BOM settings and refuses corrupt JSON", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "feynman-service-tier-bom-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const settingsPath = join(dir, "settings.json");

	writeFileSync(settingsPath, "\uFEFF" + JSON.stringify({ theme: "feynman", serviceTier: "flex" }), "utf8");
	assert.equal(getConfiguredServiceTier(settingsPath), "flex");
	setConfiguredServiceTier(settingsPath, "priority");
	const raw = readFileSync(settingsPath, "utf8");
	assert.equal(raw.startsWith("\uFEFF"), false);
	assert.deepEqual(JSON.parse(raw), { theme: "feynman", serviceTier: "priority" });

	writeFileSync(settingsPath, "{broken", "utf8");
	assert.throws(() => setConfiguredServiceTier(settingsPath, "auto"), /Configurações inválidas do Feynman/);
	assert.equal(readFileSync(settingsPath, "utf8"), "{broken");
});

test("extension service-tier controls handle UTF-8 BOM settings and refuse corrupt JSON", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "feynman-ext-service-tier-"));
	const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
	const prevTier = process.env.FEYNMAN_SERVICE_TIER;
	process.env.PI_CODING_AGENT_DIR = dir;
	delete process.env.FEYNMAN_SERVICE_TIER;
	t.after(() => {
		if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
		if (prevTier === undefined) delete process.env.FEYNMAN_SERVICE_TIER;
		else process.env.FEYNMAN_SERVICE_TIER = prevTier;
		rmSync(dir, { recursive: true, force: true });
	});

	const handlers = new Map<string, (...args: unknown[]) => unknown>();
	const commands = new Map<string, (args: string, ctx: unknown) => Promise<void>>();
	const fakePi = {
		on: (event: string, handler: (...args: unknown[]) => unknown) => { handlers.set(event, handler); },
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) => { commands.set(name, def.handler); },
	} as unknown as ExtensionAPI;
	registerServiceTierControls(fakePi);

	const settingsPath = join(dir, "settings.json");
	writeFileSync(settingsPath, "\uFEFF" + JSON.stringify({ theme: "feynman", serviceTier: "flex" }), "utf8");

	const beforeRequest = handlers.get("before_provider_request");
	assert.ok(beforeRequest);
	const payload = beforeRequest({ payload: { model: "gpt-6" } }, { model: { provider: "openai" } }) as Record<string, unknown>;
	assert.equal(payload.service_tier, "flex");

	const notifications: Array<{ msg: string; level: string }> = [];
	const cmd = commands.get("service-tier");
	assert.ok(cmd);
	await cmd("priority", { hasUI: false, ui: { notify: (msg: string, level: string) => notifications.push({ msg, level }) } });
	const raw = readFileSync(settingsPath, "utf8");
	assert.equal(raw.startsWith("\uFEFF"), false);
	assert.deepEqual(JSON.parse(raw), { theme: "feynman", serviceTier: "priority" });
	assert.equal(notifications.at(-1)?.msg, "Nível de serviço definido como priority.");

	writeFileSync(settingsPath, "{broken", "utf8");
	await assert.rejects(
		cmd("auto", { hasUI: false, ui: { notify: () => {} } }),
		/Configurações inválidas do Feynman/,
	);
	assert.equal(readFileSync(settingsPath, "utf8"), "{broken");
});

test("resolveProviderServiceTier filters unsupported provider+tier pairs", () => {
	assert.equal(resolveProviderServiceTier("openai", "priority"), "priority");
	assert.equal(resolveProviderServiceTier("openai-codex", "flex"), "flex");
	assert.equal(resolveProviderServiceTier("anthropic", "standard_only"), "standard_only");
	assert.equal(resolveProviderServiceTier("anthropic", "priority"), undefined);
	assert.equal(resolveProviderServiceTier("google", "priority"), undefined);
});
