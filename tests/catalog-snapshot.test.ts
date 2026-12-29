import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildModelStatusSnapshotFromRecords, getSupportedModelRecords, isProClassModelSpec } from "../src/model/catalog.js";
import { resolveModelProviderForCommand } from "../src/model/commands.js";

test("buildModelStatusSnapshotFromRecords returns empty guidance when model is set and valid", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[{ provider: "anthropic", id: "claude-opus-4-6" }],
		[{ provider: "anthropic", id: "claude-opus-4-6" }],
		"anthropic/claude-opus-4-6",
	);

	assert.equal(snapshot.currentValid, true);
	assert.equal(snapshot.current, "anthropic/claude-opus-4-6");
	assert.equal(snapshot.guidance.length, 0);
});

test("buildModelStatusSnapshotFromRecords emits guidance when no models are available", () => {
	const snapshot = buildModelStatusSnapshotFromRecords([], [], undefined);

	assert.equal(snapshot.currentValid, false);
	assert.equal(snapshot.current, undefined);
	assert.equal(snapshot.recommended, undefined);
	assert.ok(snapshot.guidance.some((line) => line.includes("Nenhum modelo autenticado do Pi")));
	assert.ok(snapshot.guidance.some((line) => line.includes("feynman model login <provedor>")));
	assert.ok(snapshot.guidance.some((line) => line.includes("feynman model list")));
	assert.ok(snapshot.guidance.every((line) => !line.includes("feynman setup model")));
});

test("buildModelStatusSnapshotFromRecords emits guidance when no default model is set", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[{ provider: "openai", id: "gpt-5.5" }],
		[{ provider: "openai", id: "gpt-5.5" }],
		undefined,
	);

	assert.equal(snapshot.currentValid, false);
	assert.equal(snapshot.current, undefined);
	assert.ok(snapshot.guidance.some((line) => line.includes("Nenhum modelo padrão de pesquisa")));
	assert.ok(snapshot.guidance.some((line) => line.includes("feynman model set <provedor/modelo>")));
	assert.ok(snapshot.guidance.some((line) => line.includes("feynman model list")));
	assert.ok(snapshot.guidance.every((line) => !line.includes("feynman setup model")));
});

test("buildModelStatusSnapshotFromRecords does not suggest setup model for Pro-only auth", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[{ provider: "test-provider", id: "sample-pro-model" }],
		[{ provider: "test-provider", id: "sample-pro-model" }],
		undefined,
	);

	assert.equal(snapshot.currentValid, false);
	assert.ok(snapshot.guidance.some((line) => line.includes("modelos premium da linha Pro estão desativados")));
	assert.ok(snapshot.guidance.some((line) => line.includes("feynman model list")));
	assert.ok(snapshot.guidance.every((line) => !line.includes("feynman setup model")));
});

test("buildModelStatusSnapshotFromRecords excludes Pro-class provider and model strings from recommendations", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "test-pro-provider", id: "sample-model" },
			{ provider: "test-provider", id: "sample-pro-model" },
			{ provider: "openai", id: "gpt-5.5" },
		],
		[
			{ provider: "test-pro-provider", id: "sample-model" },
			{ provider: "test-provider", id: "sample-pro-model" },
			{ provider: "openai", id: "gpt-5.5" },
		],
		undefined,
	);

	assert.deepEqual(snapshot.availableModels, ["openai/gpt-5.5"]);
	assert.equal(snapshot.recommended, "openai/gpt-5.5");
});

test("DeepSeek V4 Pro IDs remain available while genuine premium Pro models stay blocked", () => {
	for (const spec of [
		"deepseek/deepseek-v4-pro",
		"baseten/deepseek-ai/DeepSeek-V4-Pro",
		"fireworks/accounts/fireworks/models/deepseek-v4-pro",
		"openrouter/deepseek/deepseek-v4-pro",
		"deepseek/deepseek-v4-pro-0813",
		"baseten/deepseek-ai/DeepSeek-V4-Pro-0813",
		"huggingface/deepseek-ai/DeepSeek-V4-Pro-0813",
		"openrouter/deepseek/deepseek-v4-pro-0813",
		"qwen-token-plan/deepseek-v4-pro-0813",
		"upstage/solar-pro-4",
		"openrouter/upstage/solar-pro-4",
		"openrouter/upstage/solar-pro-4-contributor",
	]) {
		assert.equal(isProClassModelSpec(spec), false, spec);
	}
	assert.equal(isProClassModelSpec("google/gemini-3.1-pro"), true);
	assert.equal(isProClassModelSpec("openai/o1-pro"), true);
	assert.equal(isProClassModelSpec("vendor/not-deepseek-v4-pro"), true);
	assert.equal(isProClassModelSpec("vendor/not-solar-pro-4"), true);
	const previousBypass = process.env.FEYNMAN_ALLOW_PRO_MODELS;
	try {
		process.env.FEYNMAN_ALLOW_PRO_MODELS = "google/gemini-3.1-pro";
		assert.equal(isProClassModelSpec("google/gemini-3.1-pro"), true);
	} finally {
		if (previousBypass === undefined) delete process.env.FEYNMAN_ALLOW_PRO_MODELS;
		else process.env.FEYNMAN_ALLOW_PRO_MODELS = previousBypass;
	}

	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "nebius", id: "deepseek-ai/DeepSeek-V4-Pro" },
			{ provider: "google", id: "gemini-3.1-pro" },
		],
		[
			{ provider: "nebius", id: "deepseek-ai/DeepSeek-V4-Pro" },
			{ provider: "google", id: "gemini-3.1-pro" },
		],
		undefined,
	);

	assert.deepEqual(snapshot.availableModels, ["nebius/deepseek-ai/DeepSeek-V4-Pro"]);
	assert.equal(snapshot.recommended, "nebius/deepseek-ai/DeepSeek-V4-Pro");
});

test("buildModelStatusSnapshotFromRecords marks provider as configured only when it has available models", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "anthropic", id: "claude-opus-4-6" },
			{ provider: "openai", id: "gpt-5.5" },
		],
		[{ provider: "openai", id: "gpt-5.5" }],
		"openai/gpt-5.5",
	);

	const anthropicProvider = snapshot.providers.find((provider) => provider.id === "anthropic");
	const openaiProvider = snapshot.providers.find((provider) => provider.id === "openai");

	assert.ok(anthropicProvider);
	assert.equal(anthropicProvider!.configured, false);
	assert.equal(anthropicProvider!.supportedModels, 1);
	assert.equal(anthropicProvider!.availableModels, 0);

	assert.ok(openaiProvider);
	assert.equal(openaiProvider!.configured, true);
	assert.equal(openaiProvider!.supportedModels, 1);
	assert.equal(openaiProvider!.availableModels, 1);
});

test("buildModelStatusSnapshotFromRecords marks provider as current when selected model belongs to it", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "anthropic", id: "claude-opus-4-6" },
			{ provider: "openai", id: "gpt-5.5" },
		],
		[
			{ provider: "anthropic", id: "claude-opus-4-6" },
			{ provider: "openai", id: "gpt-5.5" },
		],
		"anthropic/claude-opus-4-6",
	);

	const anthropicProvider = snapshot.providers.find((provider) => provider.id === "anthropic");
	const openaiProvider = snapshot.providers.find((provider) => provider.id === "openai");

	assert.equal(anthropicProvider!.current, true);
	assert.equal(openaiProvider!.current, false);
});

test("buildModelStatusSnapshotFromRecords returns available models sorted by research preference", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "openai", id: "gpt-5.5" },
			{ provider: "anthropic", id: "claude-opus-4-6" },
			{ provider: "anthropic", id: "claude-opus-4-7" },
			{ provider: "anthropic", id: "claude-opus-4-8" },
		],
		[
			{ provider: "openai", id: "gpt-5.5" },
			{ provider: "anthropic", id: "claude-opus-4-6" },
			{ provider: "anthropic", id: "claude-opus-4-7" },
			{ provider: "anthropic", id: "claude-opus-4-8" },
		],
		undefined,
	);

	assert.equal(snapshot.availableModels[0], "anthropic/claude-opus-4-8");
	assert.equal(snapshot.availableModels[1], "anthropic/claude-opus-4-7");
	assert.equal(snapshot.availableModels[2], "anthropic/claude-opus-4-6");
	assert.equal(snapshot.availableModels[3], "openai/gpt-5.5");
	assert.equal(snapshot.availableModels.length, 4);
	assert.equal(snapshot.recommended, "anthropic/claude-opus-4-8");
});

test("buildModelStatusSnapshotFromRecords prefers current OpenCode Zen models over older Zen fallbacks", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "opencode", id: "gpt-5.5" },
			{ provider: "opencode", id: "claude-opus-4-6" },
			{ provider: "opencode", id: "claude-opus-4-8" },
			{ provider: "opencode", id: "kimi-k2.6" },
		],
		[
			{ provider: "opencode", id: "gpt-5.5" },
			{ provider: "opencode", id: "claude-opus-4-6" },
			{ provider: "opencode", id: "claude-opus-4-8" },
			{ provider: "opencode", id: "kimi-k2.6" },
		],
		undefined,
	);

	assert.equal(snapshot.availableModels[0], "opencode/claude-opus-4-8");
	assert.equal(snapshot.availableModels[1], "opencode/claude-opus-4-6");
	assert.equal(snapshot.availableModels[2], "opencode/gpt-5.5");
	assert.equal(snapshot.availableModels[3], "opencode/kimi-k2.6");
	assert.equal(snapshot.recommended, "opencode/claude-opus-4-8");
});

test("buildModelStatusSnapshotFromRecords prefers the newest OpenRouter OpenAI GPT fallback", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "openrouter", id: "openai/gpt-5.4" },
			{ provider: "openrouter", id: "openai/gpt-5.5" },
			{ provider: "openrouter", id: "openai/gpt-5.3-codex" },
		],
		[
			{ provider: "openrouter", id: "openai/gpt-5.4" },
			{ provider: "openrouter", id: "openai/gpt-5.5" },
			{ provider: "openrouter", id: "openai/gpt-5.3-codex" },
		],
		undefined,
	);

	assert.equal(snapshot.availableModels[0], "openrouter/openai/gpt-5.5");
	assert.equal(snapshot.availableModels[1], "openrouter/openai/gpt-5.4");
	assert.equal(snapshot.availableModels[2], "openrouter/openai/gpt-5.3-codex");
	assert.equal(snapshot.recommended, "openrouter/openai/gpt-5.5");
	assert.match(snapshot.recommendationReason ?? "", /GPT mais recente do OpenRouter/);
});

test("buildModelStatusSnapshotFromRecords prefers the OpenCode Go default lineup", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "opencode-go", id: "glm-5" },
			{ provider: "opencode-go", id: "glm-5.1" },
			{ provider: "opencode-go", id: "kimi-k2.7-code" },
			{ provider: "opencode-go", id: "minimax-m2.7" },
		],
		[
			{ provider: "opencode-go", id: "glm-5" },
			{ provider: "opencode-go", id: "glm-5.1" },
			{ provider: "opencode-go", id: "kimi-k2.7-code" },
			{ provider: "opencode-go", id: "minimax-m2.7" },
		],
		undefined,
	);

	assert.equal(snapshot.availableModels[0], "opencode-go/kimi-k2.7-code");
	assert.equal(snapshot.availableModels[1], "opencode-go/glm-5.1");
	assert.equal(snapshot.availableModels[2], "opencode-go/minimax-m2.7");
	assert.equal(snapshot.availableModels[3], "opencode-go/glm-5");
	assert.equal(snapshot.recommended, "opencode-go/kimi-k2.7-code");
});

test("buildModelStatusSnapshotFromRecords sorts OpenCode providers with first-class providers", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "xai", id: "grok-4" },
			{ provider: "opencode-go", id: "kimi-k2.6" },
			{ provider: "opencode", id: "gpt-5.5" },
			{ provider: "google", id: "gemini-3-flash" },
		],
		[],
		undefined,
	);

	assert.deepEqual(snapshot.providers.map((provider) => provider.id), [
		"opencode",
		"opencode-go",
		"google",
		"xai",
	]);
});

test("buildModelStatusSnapshotFromRecords prefers MiniMax M4 over M3, M3.1 Flash, and M2.7", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "minimax", id: "MiniMax-M2.7" },
			{ provider: "minimax", id: "MiniMax-M3" },
			{ provider: "minimax", id: "MiniMax-M3.1-Flash" },
			{ provider: "minimax", id: "MiniMax-M4" },
		],
		[
			{ provider: "minimax", id: "MiniMax-M2.7" },
			{ provider: "minimax", id: "MiniMax-M3" },
			{ provider: "minimax", id: "MiniMax-M3.1-Flash" },
			{ provider: "minimax", id: "MiniMax-M4" },
		],
		undefined,
	);

	assert.equal(snapshot.availableModels[0], "minimax/MiniMax-M4");
	assert.equal(snapshot.availableModels[1], "minimax/MiniMax-M3");
	assert.equal(snapshot.availableModels[2], "minimax/MiniMax-M3.1-Flash");
	assert.equal(snapshot.availableModels[3], "minimax/MiniMax-M2.7");
	assert.equal(snapshot.recommended, "minimax/MiniMax-M4");
});

test("buildModelStatusSnapshotFromRecords labels Google AI Ultra and prefers Gemini 4 over Flash-Lite", () => {
	const models = [
		{ provider: "google-ai-ultra", id: "gemini-3.5-flash-lite" },
		{ provider: "google-ai-ultra", id: "gemini-4-carbon" },
		{ provider: "google-ai-ultra", id: "gemini-4-neon" },
	];
	const snapshot = buildModelStatusSnapshotFromRecords(models, models, undefined);

	assert.equal(snapshot.providers[0]?.id, "google-ai-ultra");
	assert.equal(snapshot.providers[0]?.label, "Google AI Ultra");
	assert.match(snapshot.recommended ?? "", /^google-ai-ultra\/gemini-4-/);
	assert.equal(snapshot.availableModels[snapshot.availableModels.length - 1], "google-ai-ultra/gemini-3.5-flash-lite");
});

test("buildModelStatusSnapshotFromRecords labels Radius and prefers Claude Opus over Haiku", () => {
	const models = [
		{ provider: "radius", id: "claude-haiku-4-5" },
		{ provider: "radius", id: "gpt-6.1-terra" },
		{ provider: "radius", id: "claude-sonnet-5-5" },
		{ provider: "radius", id: "claude-opus-5-5" },
	];
	const snapshot = buildModelStatusSnapshotFromRecords(models, models, undefined);

	assert.equal(snapshot.providers[0]?.id, "radius");
	assert.equal(snapshot.providers[0]?.label, "Radius");
	assert.equal(snapshot.recommended, "radius/claude-opus-5-5");
	assert.deepEqual(snapshot.availableModels, [
		"radius/claude-opus-5-5",
		"radius/claude-sonnet-5-5",
		"radius/gpt-6.1-terra",
		"radius/claude-haiku-4-5",
	]);
});

test("buildModelStatusSnapshotFromRecords prefers Gemini Helium over Gemini 4 and Flash-Lite on Google AI Ultra and Google", () => {
	const ultraModels = [
		{ provider: "google-ai-ultra", id: "gemini-3.5-flash-lite" },
		{ provider: "google-ai-ultra", id: "gemini-4-carbon" },
		{ provider: "google-ai-ultra", id: "gemini-4-hydrogen" },
		{ provider: "google-ai-ultra", id: "gemini-4-neon" },
		{ provider: "google-ai-ultra", id: "gemini-helium" },
	];
	const ultraSnapshot = buildModelStatusSnapshotFromRecords(ultraModels, ultraModels, undefined);

	assert.equal(ultraSnapshot.recommended, "google-ai-ultra/gemini-helium");
	assert.equal(ultraSnapshot.availableModels[0], "google-ai-ultra/gemini-helium");
	assert.equal(ultraSnapshot.availableModels[ultraSnapshot.availableModels.length - 1], "google-ai-ultra/gemini-3.5-flash-lite");

	const googleModels = [
		{ provider: "google", id: "gemini-3.5-flash-lite" },
		{ provider: "google", id: "gemini-4-neon" },
		{ provider: "google", id: "gemini-helium" },
	];
	const googleSnapshot = buildModelStatusSnapshotFromRecords(googleModels, googleModels, undefined);
	assert.equal(googleSnapshot.recommended, "google/gemini-helium");
	assert.deepEqual(googleSnapshot.availableModels, [
		"google/gemini-helium",
		"google/gemini-4-neon",
		"google/gemini-3.5-flash-lite",
	]);
});

test("buildModelStatusSnapshotFromRecords prefers Claude Opus 5.6 over Opus 5.5 and Sonnet 5.6", () => {
	const models = [
		{ provider: "anthropic", id: "claude-sonnet-5-6" },
		{ provider: "anthropic", id: "claude-opus-5-5" },
		{ provider: "anthropic", id: "claude-opus-5-6" },
	];
	const snapshot = buildModelStatusSnapshotFromRecords(models, models, undefined);
	assert.equal(snapshot.recommended, "anthropic/claude-opus-5-6");
	assert.deepEqual(snapshot.availableModels, [
		"anthropic/claude-opus-5-6",
		"anthropic/claude-opus-5-5",
		"anthropic/claude-sonnet-5-6",
	]);
});

test("Pi 1.12.0 exposes Claude 5.6 (including Copilot and Radius), Gemini Helium, and GPT-6.3 Astra and resolves radius OAuth login", async () => {
	const authPath = join(mkdtempSync(join(tmpdir(), "feynman-cat-auth-")), "auth.json");
	writeFileSync(authPath, "{}\n", "utf8");
	const supported = new Set((await getSupportedModelRecords(authPath)).map((m) => `${m.provider}/${m.id}`));
	assert.equal(supported.has("anthropic/claude-opus-5-6"), true);
	assert.equal(supported.has("anthropic/claude-sonnet-5-6"), true);
	assert.equal(supported.has("github-copilot/claude-opus-5.6"), true);
	assert.equal(supported.has("radius/claude-opus-5-6"), true);
	assert.equal(supported.has("google/gemini-helium"), true);
	assert.equal(supported.has("google-ai-ultra/gemini-helium"), true);
	assert.equal(supported.has("openai/gpt-6.3-astra"), true);
	assert.equal(supported.has("openai-codex/gpt-6.3-astra"), true);
	assert.deepEqual(await resolveModelProviderForCommand(authPath, "radius"), { kind: "oauth", id: "radius" });
});

test("buildModelStatusSnapshotFromRecords sets currentValid false when current model is not in available list", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[{ provider: "anthropic", id: "claude-opus-4-6" }],
		[],
		"anthropic/claude-opus-4-6",
	);

	assert.equal(snapshot.currentValid, false);
	assert.equal(snapshot.current, "anthropic/claude-opus-4-6");
});
