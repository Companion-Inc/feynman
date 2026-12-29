import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	appendWorkflowFlagPositionals,
	buildLocalModelWorkflowNotice,
	resolveAlphaPassthroughArgs,
	resolveInitialPrompt,
	resolvePiPromptOptions,
	resolveThinkingConfig,
	shouldRunInteractiveSetup,
} from "../src/cli.js";
import { buildModelStatusSnapshotFromRecords, choosePreferredModelRecord, chooseRecommendedModel, getAvailableModelRecords, getSupportedModelRecords, isProClassModelSpec } from "../src/model/catalog.js";
import { getOrCreateDeviceId, isLocalModelProvider, resolveModelProviderForCommand, setDefaultModelSpec } from "../src/model/commands.js";
import { createModelRuntime } from "../src/model/registry.js";
import { canonicalizeModelSpec, parseModelSpec } from "../src/pi/settings.js";

function createAuthPath(contents: Record<string, unknown>): string {
	const root = mkdtempSync(join(tmpdir(), "feynman-auth-"));
	const authPath = join(root, "auth.json");
	writeFileSync(authPath, JSON.stringify(contents, null, 2) + "\n", "utf8");
	return authPath;
}

const MODEL_ENV_KEYS = [
	"ANTHROPIC_API_KEY",
	"OPENAI_API_KEY",
	"GOOGLE_API_KEY",
	"GEMINI_API_KEY",
	"OPENROUTER_API_KEY",
	"OPENCODE_API_KEY", "OPENCODE_ZEN_API_KEY", "RADIUS_API_KEY",
	"MINIMAX_API_KEY",
	"MINIMAX_CN_API_KEY",
	"KIMI_API_KEY",
];

async function withoutModelEnv<T>(callback: () => T | Promise<T>): Promise<T> {
	const savedEnv = Object.fromEntries(MODEL_ENV_KEYS.map((key) => [key, process.env[key]]));
	for (const key of MODEL_ENV_KEYS) {
		delete process.env[key];
	}
	try {
		return await callback();
	} finally {
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
	}
}

async function getOpenAiGptModel(authPath: string): Promise<{ provider: string; id: string }> {
	const recommendation = await chooseRecommendedModel(authPath);
	assert.ok(recommendation);
	const [provider, ...idParts] = recommendation.spec.split("/");
	const id = idParts.join("/");
	assert.equal(provider, "openai");
	assert.match(id, /^gpt-\d/);
	return { provider, id };
}

function asModelSpec(model: { provider: string; id: string }): string {
	return `${model.provider}/${model.id}`;
}

test("choosePreferredModelRecord picks newest Opus and the standard GPT tier, never premium tiers", () => {
	const pick = (specs: string[]) => {
		const chosen = choosePreferredModelRecord(specs.map((spec) => {
			const [provider, id] = spec.split("/") as [string, string];
			return { provider, id };
		}));
		return chosen && `${chosen.provider}/${chosen.id}`;
	};

	assert.equal(
		pick(["openai/gpt-5.5", "openai/gpt-6-sol", "anthropic/claude-opus-4-8", "anthropic/claude-opus-5-5", "anthropic/claude-fable-5-1"]),
		"anthropic/claude-opus-5-5",
	);
	assert.equal(
		pick(["openai/gpt-5.5", "openai/gpt-5.5-pro", "openai/gpt-5.6-luna", "openai/gpt-5.6-sol", "openai/gpt-5.6-terra", "openai/gpt-6-astra", "openai/gpt-6-sol", "openai/gpt-6-luna"]),
		"openai/gpt-5.6-terra",
	);
	assert.equal(pick(["anthropic/claude-fable-5-1"]), undefined);
});

test("chooseRecommendedModel prefers the strongest authenticated research model", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
		anthropic: { type: "api_key", key: "anthropic-test-key" },
	});

	const recommendation = await chooseRecommendedModel(authPath);

	assert.equal(recommendation?.spec, "anthropic/claude-opus-5-6");
});

test("chooseRecommendedModel prefers the newest OpenAI GPT exposed by Pi", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});

	const recommendation = await chooseRecommendedModel(authPath);

	// Pi 1.5.0 catalogs GPT-6.1 tiers; Terra is the standard one.
	assert.equal(recommendation?.spec, "openai/gpt-6.1-terra");
	assert.match(recommendation?.reason ?? "", /GPT da OpenAI mais recente com autenticação/);
});

test("explicit model selection accepts DeepSeek V4 Pro but rejects premium Pro tiers", () => {
	const deepSeekSpec = "nebius/deepseek-ai/DeepSeek-V4-Pro";

	assert.equal(isProClassModelSpec(deepSeekSpec), false);
	assert.equal(isProClassModelSpec("google/gemini-3.1-pro"), true);
});

test("model specs preserve colon-bearing custom model ids and canonicalize Pi launch syntax", async () => {
	const authPath = createAuthPath({
		ollama: { type: "api_key", key: "ollama" },
	});
	const modelsPath = join(dirname(authPath), "models.json");
	writeFileSync(
		modelsPath,
		JSON.stringify({
			providers: {
				ollama: {
					baseUrl: "http://localhost:11434/v1",
					api: "openai-completions",
					apiKey: "ollama",
					models: [{ id: "qwen3:0.6b" }],
				},
			},
		}) + "\n",
		"utf8",
	);
	const registry = await createModelRuntime(authPath);

	for (const spec of ["ollama/qwen3:0.6b", "ollama:qwen3:0.6b"]) {
		const model = parseModelSpec(spec, registry);
		assert.equal(model?.provider, "ollama");
		assert.equal(model?.id, "qwen3:0.6b");
		assert.equal(canonicalizeModelSpec(spec, registry), "ollama/qwen3:0.6b");
	}
});

test("resolveAlphaPassthroughArgs preserves alpha flags after leading cwd", () => {
	assert.deepEqual(resolveAlphaPassthroughArgs(["alpha", "--help"], "/caller"), {
		args: ["--help"],
		cwd: "/caller",
	});
	assert.deepEqual(resolveAlphaPassthroughArgs(["--cwd", "/tmp/project", "alpha", "--json", "status"], "/caller"), {
		args: ["--json", "status"],
		cwd: "/tmp/project",
	});
	assert.deepEqual(resolveAlphaPassthroughArgs(["--cwd=/tmp/project", "alpha", "search", "--mode", "keyword", "sparse"], "/caller"), {
		args: ["search", "--mode", "keyword", "sparse"],
		cwd: "/tmp/project",
	});
	assert.equal(resolveAlphaPassthroughArgs(["--cwd"], "/caller"), undefined);
	assert.equal(resolveAlphaPassthroughArgs(["--model", "openai/gpt-5", "alpha"], "/caller"), undefined);
});

test("feynman alpha reaches Alpha Hub help when cwd is supplied before alpha", () => {
	const workingDir = mkdtempSync(join(tmpdir(), "feynman-alpha-cwd-"));
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-alpha-home-"));
	const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "--cwd", workingDir, "alpha", "--help"], {
		cwd: process.cwd(),
		encoding: "utf8",
		env: {
			...process.env,
			FEYNMAN_HOME: homeDir,
			FEYNMAN_TELEMETRY: "0",
		},
		maxBuffer: 1024 * 1024,
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Alpha Hub - search papers and annotate what you learn/);
	assert.doesNotMatch(result.stdout, /The open source AI research agent/);
});

test("common wrong flags and commands name the right one", () => {
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-hints-home-"));
	const run = (args: string[]) => {
		const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args], {
			cwd: process.cwd(),
			encoding: "utf8",
			env: { ...process.env, FEYNMAN_HOME: homeDir, FEYNMAN_TELEMETRY: "0" },
			input: "",
			maxBuffer: 1024 * 1024,
		});
		return `${result.stdout}\n${result.stderr}`;
	};
	assert.match(run(["--setup"]), /Você quis dizer `feynman setup`\?/);
	assert.match(run(["--list-models"]), /Você quis dizer `feynman model list`\?/);
	assert.match(run(["model", "openai/gpt-6-sol"]), /Você quis dizer `feynman model set openai\/gpt-6-sol`\?/);
	assert.match(run(["setup", "model"]), /Para escolher um modelo, execute `feynman model login` ou `feynman model set`\./);
	assert.doesNotMatch(run(["-p", "hi", "--model", "nope/none"]), /Opção desconhecida '-p'/);
	assert.match(run(["--json"]), /Você quis dizer `feynman --mode json`\?/);
	assert.match(run(["--work-dir", "x"]), /Você quis dizer `feynman --cwd <dir>`\?/);
	assert.match(run(["--update"]), /Você quis dizer `feynman update`\?/);
	assert.match(run(["model", "setup"]), /Para entrar, execute `feynman model login`\./);
	assert.match(run(["-v"]), /^\d+\.\d+\.\d+$/m);
});

test("unknown CLI flags point users to Feynman help", () => {
	const workingDir = mkdtempSync(join(tmpdir(), "feynman-unknown-option-cwd-"));
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-unknown-option-home-"));
	const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "--cwd", workingDir, "update", "--extensions"], {
		cwd: process.cwd(),
		encoding: "utf8",
		env: {
			...process.env,
			FEYNMAN_HOME: homeDir,
			FEYNMAN_TELEMETRY: "0",
		},
		maxBuffer: 1024 * 1024,
	});

	assert.equal(result.status, 1);
	assert.match(`${result.stdout}\n${result.stderr}`, /Opção desconhecida '--extensions'/);
	assert.match(`${result.stdout}\n${result.stderr}`, /Execute `feynman help` para ver os comandos e as opções disponíveis/);
});

test("packages remove accepts rm and uninstall and skips presets that are not installed", () => {
	const workingDir = mkdtempSync(join(tmpdir(), "feynman-packages-remove-cwd-"));
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-packages-remove-home-"));
	const run = (args: string[]) =>
		spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "--cwd", workingDir, "packages", ...args], {
			cwd: process.cwd(),
			encoding: "utf8",
			env: { ...process.env, FEYNMAN_HOME: homeDir, FEYNMAN_TELEMETRY: "0", NO_COLOR: "1" },
			maxBuffer: 1024 * 1024,
		});

	for (const command of ["remove", "rm", "uninstall"]) {
		const result = run([command, "memory"]);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /não está instalado/);
	}
	const unknown = run(["prune"]);
	assert.equal(unknown.status, 1);
	assert.match(unknown.stderr, /Comando packages desconhecido: prune\nUse feynman packages list, install <pacote> ou remove <pacote>\./);
});

test("packages CLI hides removed UI and bulk extras", () => {
	const workingDir = mkdtempSync(join(tmpdir(), "feynman-packages-cwd-"));
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-packages-home-"));
	const env = {
		...process.env,
		FEYNMAN_HOME: homeDir,
		FEYNMAN_TELEMETRY: "0",
		NO_COLOR: "1",
	};
	const listResult = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "--cwd", workingDir, "packages", "list"], {
		cwd: process.cwd(),
		encoding: "utf8",
		env,
		maxBuffer: 1024 * 1024,
	});

	assert.equal(listResult.status, 0, listResult.stderr);
	assert.match(listResult.stdout, /memory/);
	assert.match(listResult.stdout, /hindsight/);
	assert.match(listResult.stdout, /Guarda preferências e correções das sessões de pesquisa/);
	assert.match(listResult.stdout, /Usa o Hindsight para retomar pesquisas anteriores/);
	assert.doesNotMatch(listResult.stdout, /session-search/);
	assert.doesNotMatch(listResult.stdout, /Preference and correction memory across sessions|long-term memory for Pi|prior session transcripts/);
	assert.doesNotMatch(listResult.stdout, /all-extras|generative-ui|pi-generative-ui/);

	for (const preset of ["all-extras", "generative-ui"]) {
		const installResult = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "--cwd", workingDir, "packages", "install", preset], {
			cwd: process.cwd(),
			encoding: "utf8",
			env,
			maxBuffer: 1024 * 1024,
		});

		assert.equal(installResult.status, 1, `${preset} install unexpectedly succeeded`);
		assert.match(`${installResult.stdout}\n${installResult.stderr}`, new RegExp(`Pacote opcional desconhecido: ${preset}`));
	}
});

test("the API-key menu offers every provider Pi can sign in with an API key", async () => {
	const { listApiKeyProviders } = await import("../src/model/commands.js");
	const authPath = createAuthPath({});
	const ids = (await listApiKeyProviders(authPath)).map((provider) => provider.id);
	for (const id of ["openai", "anthropic", "deepseek", "fireworks", "together", "nvidia", "google-vertex", "amazon-bedrock"]) {
		assert.ok(ids.includes(id), id);
	}
	// Feynman-only setups for endpoints Pi has no sign-in for.
	for (const id of ["lm-studio", "litellm", "__custom__"]) assert.ok(ids.includes(id), id);
});

test("chooseRecommendedModel prefers Copilot Claude Opus over alphabetical order", async () => {
	await withoutModelEnv(async () => {
		// Copilot writes Claude versions with dots; unrecognized, they fell back to
		// alphabetical order and new users got claude-haiku-4.5.
		const authPath = createAuthPath({
			"github-copilot": { type: "oauth", refresh: "r", access: "a", expires: Date.now() + 3_600_000 },
		});

		const recommendation = await chooseRecommendedModel(authPath);

		assert.equal(recommendation?.spec, "github-copilot/claude-opus-5.6");
		assert.match(recommendation?.reason ?? "", /GitHub Copilot/);
	});
});

test("chooseRecommendedModel prefers OpenCode Zen Claude when OpenCode is the authenticated provider", async () => {
	await withoutModelEnv(async () => {
		const authPath = createAuthPath({
			opencode: { type: "api_key", key: "opencode-test-key" },
		});

		const recommendation = await chooseRecommendedModel(authPath);

		assert.equal(recommendation?.spec, "opencode/claude-opus-5-6");
	});
});

test("chooseRecommendedModel prefers OpenCode Go Kimi when OpenCode Go is the authenticated provider", async () => {
	await withoutModelEnv(async () => {
		const authPath = createAuthPath({
			"opencode-go": { type: "api_key", key: "opencode-test-key" },
		});

		const recommendation = await chooseRecommendedModel(authPath);

		assert.equal(recommendation?.spec, "opencode-go/kimi-k3");
	});
});

// Pi refreshes an expired OAuth access token on the next request, so a login
// with a refresh token is still usable; treating it as no model reopened setup.
test("getAvailableModelRecords keeps OAuth logins whose access token has expired", async () => {
	const authPath = createAuthPath({
		anthropic: {
			type: "oauth",
			access: "expired-access-token",
			refresh: "expired-refresh-token",
			expires: Date.now() - 1000,
		},
	});

	const available = await getAvailableModelRecords(authPath);

	assert.equal(available.some((model) => model.provider === "anthropic"), true);
});

test("getAvailableModelRecords keeps unexpired OAuth credentials available", async () => {
	const authPath = createAuthPath({
		anthropic: {
			type: "oauth",
			access: "current-access-token",
			refresh: "current-refresh-token",
			expires: Date.now() + 60_000,
		},
	});

	const available = await getAvailableModelRecords(authPath);

	assert.equal(available.some((model) => model.provider === "anthropic"), true);
});

test("setDefaultModelSpec accepts a unique bare model id from authenticated models", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});
	const settingsPath = join(mkdtempSync(join(tmpdir(), "feynman-settings-")), "settings.json");
	const openAiModel = await getOpenAiGptModel(authPath);
	const logs: string[] = [];
	const originalLog = console.log;

	console.log = (message?: unknown, ...optionalParams: unknown[]) => {
		logs.push([message, ...optionalParams].map(String).join(" "));
	};
	try {
		await setDefaultModelSpec(settingsPath, authPath, openAiModel.id);
	} finally {
		console.log = originalLog;
	}

	const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
		defaultProvider?: string;
		defaultModel?: string;
	};
	assert.equal(settings.defaultProvider, "openai");
	assert.equal(settings.defaultModel, openAiModel.id);
	assert.match(logs.join("\n"), /Modelo padrão de pesquisa definido como openai\//);
});

test("setDefaultModelSpec accepts provider:model syntax for authenticated models", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});
	const settingsPath = join(mkdtempSync(join(tmpdir(), "feynman-settings-")), "settings.json");

	const openAiModel = await getOpenAiGptModel(authPath);

	await setDefaultModelSpec(settingsPath, authPath, `openai:${openAiModel.id}`);

	const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
		defaultProvider?: string;
		defaultModel?: string;
	};
	assert.equal(settings.defaultProvider, "openai");
	assert.equal(settings.defaultModel, openAiModel.id);
});

test("setDefaultModelSpec accepts an authenticated DeepSeek V4 Pro model", async () => {
	const authPath = createAuthPath({
		nebius: { type: "api_key", key: "nebius-test-key" },
	});
	writeFileSync(
		join(dirname(authPath), "models.json"),
		JSON.stringify({
			providers: {
				nebius: {
					baseUrl: "https://api.studio.nebius.ai/v1",
					api: "openai-completions",
					models: [{ id: "deepseek-ai/DeepSeek-V4-Pro" }],
				},
			},
		}) + "\n",
		"utf8",
	);
	const settingsPath = join(mkdtempSync(join(tmpdir(), "feynman-settings-")), "settings.json");

	await setDefaultModelSpec(settingsPath, authPath, "nebius/deepseek-ai/DeepSeek-V4-Pro");

	const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
		defaultProvider?: string;
		defaultModel?: string;
	};
	assert.equal(settings.defaultProvider, "nebius");
	assert.equal(settings.defaultModel, "deepseek-ai/DeepSeek-V4-Pro");
});

test("setDefaultModelSpec explains why a model spec is unusable", async () => {
	await withoutModelEnv(async () => {
		const authPath = createAuthPath({ openai: { type: "api_key", key: "openai-test-key" } });
		writeFileSync(
			join(dirname(authPath), "models.json"),
			JSON.stringify({
				providers: {
					ollama: {
						baseUrl: "http://localhost:11434/v1",
						api: "openai-completions",
						models: [{ id: "qwen3:8b" }],
					},
				},
			}) + "\n",
			"utf8",
		);
		const settingsPath = join(mkdtempSync(join(tmpdir(), "feynman-settings-")), "settings.json");
		const openAiModel = await getOpenAiGptModel(authPath);

		await assert.rejects(
			setDefaultModelSpec(settingsPath, authPath, "ollama:qwen3:8b"),
			/ollama\/qwen3:8b não tem chave de API\. .*Adicione "apiKey": "local" ao provedor ollama em .*models\.json/,
		);
		await assert.rejects(
			setDefaultModelSpec(settingsPath, authPath, "anthropic/claude-opus-5-5"),
			/anthropic\/claude-opus-5-5 não tem credenciais\. Execute `feynman model login anthropic` primeiro\./,
		);
		const partialId = openAiModel.id.slice(0, -2);
		await assert.rejects(
			setDefaultModelSpec(settingsPath, authPath, partialId),
			new RegExp(`Modelo desconhecido: ${partialId}\\. Você quis dizer .*openai/${openAiModel.id}.*\\? Execute \`feynman model list\``),
		);
	});
});

test("--tui-mode reaches Pi, which validates it", () => {
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-tui-mode-home-"));
	const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "--tui-mode", "bogus", "--mode", "rpc", "--no-session"], {
		cwd: process.cwd(),
		encoding: "utf8",
		env: { ...process.env, FEYNMAN_HOME: homeDir, FEYNMAN_TELEMETRY: "0" },
		input: "",
		maxBuffer: 1024 * 1024,
	});
	assert.equal(result.status, 1);
	assert.match(`${result.stdout}\n${result.stderr}`, /Invalid TUI mode "bogus"/);
	assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /Unknown option '--tui-mode'/);
});

test("model help lists model commands, and -h is an alias for --help", () => {
	const homeDir = mkdtempSync(join(tmpdir(), "feynman-model-help-home-"));
	const run = (args: string[]) =>
		spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args], {
			cwd: process.cwd(),
			encoding: "utf8",
			env: { ...process.env, FEYNMAN_HOME: homeDir, FEYNMAN_TELEMETRY: "0" },
			maxBuffer: 1024 * 1024,
		});

	const help = run(["model", "help"]);
	assert.equal(help.status, 0);
	assert.match(help.stdout, /feynman model set/);
	assert.match(help.stdout, /feynman model login/);

	const unknown = run(["model", "change"]);
	assert.equal(unknown.status, 1);
	assert.match(unknown.stderr, /Comando model desconhecido: change\nExecute `feynman model help` para ver os comandos de modelo\./);

	const shortHelp = run(["-h"]);
	assert.equal(shortHelp.status, 0);
	assert.match(shortHelp.stdout, /feynman model list/);
});

test("OAuth login reuses one device ID stored in the agent settings", async () => {
	const authPath = createAuthPath({});
	const settingsPath = join(dirname(authPath), "settings.json");
	writeFileSync(settingsPath, JSON.stringify({ defaultProvider: "openai", defaultModel: "gpt-5.6-terra" }));

	const first = await getOrCreateDeviceId(authPath);
	assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.equal(await getOrCreateDeviceId(authPath), first);
	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")), { defaultProvider: "openai", defaultModel: "gpt-5.6-terra", deviceId: first });
});

test("resolveModelProviderForCommand falls back to API-key providers when OAuth is unavailable", async () => {
	const authPath = createAuthPath({});

	const resolved = await resolveModelProviderForCommand(authPath, "google");

	assert.equal(resolved?.kind, "api-key");
	assert.equal(resolved?.id, "google");
});

test("resolveModelProviderForCommand supports LM Studio as a first-class local provider", async () => {
	const authPath = createAuthPath({});

	const resolved = await resolveModelProviderForCommand(authPath, "lm-studio");

	assert.equal(resolved?.kind, "api-key");
	assert.equal(resolved?.id, "lm-studio");
});

test("resolveModelProviderForCommand supports LiteLLM as a first-class proxy provider", async () => {
	const authPath = createAuthPath({});

	const resolved = await resolveModelProviderForCommand(authPath, "litellm");

	assert.equal(resolved?.kind, "api-key");
	assert.equal(resolved?.id, "litellm");
});

test("resolveModelProviderForCommand prefers OAuth when a provider supports both auth modes", async () => {
	const authPath = createAuthPath({});

	const resolved = await resolveModelProviderForCommand(authPath, "anthropic");

	assert.equal(resolved?.kind, "oauth");
	assert.equal(resolved?.id, "anthropic");
});

test("setDefaultModelSpec prefers the explicitly configured provider when a bare model id is ambiguous", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});
	const settingsPath = join(mkdtempSync(join(tmpdir(), "feynman-settings-")), "settings.json");
	const openAiModel = await getOpenAiGptModel(authPath);

	await setDefaultModelSpec(settingsPath, authPath, openAiModel.id);

	const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
		defaultProvider?: string;
		defaultModel?: string;
	};
	assert.equal(settings.defaultProvider, "openai");
	assert.equal(settings.defaultModel, openAiModel.id);
});

test("buildModelStatusSnapshotFromRecords flags an invalid current model and suggests a replacement", () => {
	const snapshot = buildModelStatusSnapshotFromRecords(
		[
			{ provider: "anthropic", id: "claude-opus-4-6" },
			{ provider: "openai", id: "gpt-5.5" },
		],
		[{ provider: "openai", id: "gpt-5.5" }],
		"anthropic/claude-opus-4-6",
	);

	assert.equal(snapshot.currentValid, false);
	assert.equal(snapshot.recommended, "openai/gpt-5.5");
	assert.ok(snapshot.guidance.some((line) => line.includes("Modelo padrão configurado indisponível")));
});

for (const [provider, cred, expected] of [
	["minimax", { type: "api_key", key: "minimax-test-key" }, /^minimax\/MiniMax-M4$/],
	["minimax-cn", { type: "api_key", key: "minimax-test-key" }, /^minimax-cn\/MiniMax-M4$/],
	["google-ai-ultra", { type: "oauth", access: "test-access", refresh: "test-refresh", expires: Date.now() + 3_600_000 }, /^google-ai-ultra\/gemini-helium$/],
	["radius", { type: "api_key", key: "radius-test-key" }, /^radius\/claude-opus-5-6$/],
] as const) {
	test(`chooseRecommendedModel selects flagship model when authenticated with ${provider}`, async () => {
		await withoutModelEnv(async () => {
			const recommendation = await chooseRecommendedModel(createAuthPath({ [provider]: cred }));
			assert.match(recommendation?.spec ?? "", expected);
		});
	});
}

test("chooseRecommendedModel prefers kimi-for-coding when Kimi Coding is the authenticated provider", async () => {
	await withoutModelEnv(async () => {
		const authPath = createAuthPath({
			"kimi-coding": { type: "api_key", key: "kimi-test-key" },
		});

		const recommendation = await chooseRecommendedModel(authPath);

		assert.equal(recommendation?.spec, "kimi-coding/kimi-for-coding");
	});
});

test("resolveInitialPrompt maps top-level research commands to Pi slash workflows", () => {
	const workflows = new Set([
		"lit",
		"deepresearch",
		"review",
		"audit",
		"replicate",
		"recipe",
		"compare",
		"draft",
		"autoresearch",
		"summarize",
		"log",
	]);
	assert.equal(resolveInitialPrompt("lit", ["tool-using", "agents"], undefined, workflows), "/lit tool-using agents");
	assert.equal(resolveInitialPrompt("deepresearch", ["scaling", "laws"], undefined, workflows), "/deepresearch scaling laws");
	assert.equal(resolveInitialPrompt("review", ["paper.md"], undefined, workflows), "/review paper.md");
	assert.equal(resolveInitialPrompt("audit", ["2401.12345"], undefined, workflows), "/audit 2401.12345");
	assert.equal(resolveInitialPrompt("replicate", ["chain-of-thought"], undefined, workflows), "/replicate chain-of-thought");
	assert.equal(resolveInitialPrompt("recipe", ["math", "reasoning"], undefined, workflows), "/recipe math reasoning");
	assert.equal(resolveInitialPrompt("compare", ["tool", "use"], undefined, workflows), "/compare tool use");
	assert.equal(resolveInitialPrompt("draft", ["mechanistic", "interp"], undefined, workflows), "/draft mechanistic interp");
	assert.equal(resolveInitialPrompt("autoresearch", ["gsm8k"], undefined, workflows), "/autoresearch gsm8k");
	assert.equal(resolveInitialPrompt("summarize", ["README.md"], undefined, workflows), "/summarize README.md");
	assert.equal(resolveInitialPrompt("log", [], undefined, workflows), "/log");
	assert.equal(resolveInitialPrompt("chat", ["hello"], undefined, workflows), "hello");
	assert.equal(resolveInitialPrompt("unknown", ["topic"], undefined, workflows), "unknown topic");
});

test("appendWorkflowFlagPositionals preserves summarize CLI flags parsed after positionals", () => {
	assert.deepEqual(
		appendWorkflowFlagPositionals("summarize", ["paper.md"], {
			"window-size": "2000",
			overlap: "200",
			"tier1-threshold": "8000",
			"tier2-threshold": "20000",
		}),
		["paper.md", "--window-size", "2000", "--overlap", "200", "--tier1-threshold", "8000", "--tier2-threshold", "20000"],
	);
	assert.deepEqual(appendWorkflowFlagPositionals("review", ["paper.md"], { "window-size": "2000" }), ["paper.md"]);
});

test("resolveThinkingConfig only passes launch thinking when explicitly configured", () => {
	assert.deepEqual(resolveThinkingConfig(undefined), {
		defaultThinkingLevel: "medium",
		launchThinkingLevel: undefined,
	});
	assert.deepEqual(resolveThinkingConfig("high"), {
		defaultThinkingLevel: "high",
		launchThinkingLevel: "high",
	});
	assert.deepEqual(resolveThinkingConfig("not-a-level"), {
		defaultThinkingLevel: "medium",
		launchThinkingLevel: undefined,
	});
});

test("resolvePiPromptOptions keeps top-level workflows interactive when stdin is a tty", () => {
	const workflows = new Set(["deepresearch", "summarize"]);

	assert.deepEqual(resolvePiPromptOptions("deepresearch", ["BM25"], undefined, workflows), {
		initialPrompt: "/deepresearch BM25",
	});
	assert.deepEqual(resolvePiPromptOptions("chat", ["hello"], undefined, workflows), {
		initialPrompt: "hello",
	});
	assert.deepEqual(resolvePiPromptOptions(undefined, [], "hello", workflows), {
		oneShotPrompt: "hello",
	});
	assert.deepEqual(resolvePiPromptOptions(undefined, [], undefined, workflows), {});
});

test("shouldRunInteractiveSetup triggers on first run when no default model is configured", async () => {
	const authPath = createAuthPath({});

	assert.equal(await shouldRunInteractiveSetup(undefined, undefined, true, authPath), true);
});

test("shouldRunInteractiveSetup triggers when the configured default model is unavailable", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});

	assert.equal(await shouldRunInteractiveSetup(undefined, "anthropic/claude-opus-4-6", true, authPath), true);
});

test("shouldRunInteractiveSetup skips onboarding when the configured default model is available", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});
	const openAiModel = await getOpenAiGptModel(authPath);

	assert.equal(await shouldRunInteractiveSetup(undefined, asModelSpec(openAiModel), true, authPath), false);
});

test("shouldRunInteractiveSetup skips onboarding for explicit model overrides or non-interactive terminals", async () => {
	const authPath = createAuthPath({
		openai: { type: "api_key", key: "openai-test-key" },
	});
	const openAiModel = await getOpenAiGptModel(authPath);

	assert.equal(await shouldRunInteractiveSetup(asModelSpec(openAiModel), undefined, true, authPath), false);
	assert.equal(await shouldRunInteractiveSetup(undefined, undefined, false, authPath), false);
});

test("isLocalModelProvider flags known local provider ids without consulting models.json", async () => {
	const authPath = createAuthPath({});

	assert.equal(await isLocalModelProvider(authPath, "ollama"), true);
	assert.equal(await isLocalModelProvider(authPath, "lm-studio"), true);
	assert.equal(await isLocalModelProvider(authPath, "vllm"), true);
	assert.equal(await isLocalModelProvider(authPath, "anthropic"), false);
	assert.equal(await isLocalModelProvider(authPath, ""), false);
});

test("isLocalModelProvider reads models.json the way Pi does: comments, model baseUrl overrides, built-in overrides", async () => {
	const authPath = createAuthPath({});
	writeFileSync(
		join(authPath, "..", "models.json"),
		`{
	// Pi accepts comments in models.json.
	"providers": {
		"my-proxy": { "baseUrl": "http://127.0.0.1:8000/v1" },
		"per-model": {
			"baseUrl": "https://example.com/v1", "api": "openai-completions", "apiKey": "k",
			"models": [{ "id": "m", "baseUrl": "http://localhost:9000/v1" }]
		},
		"openai": { "baseUrl": "http://0.0.0.0:1234/v1" }
	}
}
`,
		"utf8",
	);

	assert.equal(await isLocalModelProvider(authPath, "my-proxy"), true);
	assert.equal(await isLocalModelProvider(authPath, "per-model"), true);
	assert.equal(await isLocalModelProvider(authPath, "openai"), true);
	assert.equal(await isLocalModelProvider(authPath, "anthropic"), false);
});

test("isLocalModelProvider flags custom providers whose models.json baseUrl points at localhost", async () => {
	const authPath = createAuthPath({});
	const modelsJsonPath = join(authPath, "..", "models.json");
	writeFileSync(
		modelsJsonPath,
		JSON.stringify({
			providers: {
				"my-proxy": { baseUrl: "http://127.0.0.1:8000/v1" },
				openrouter: { baseUrl: "https://openrouter.ai/api/v1" },
			},
		}) + "\n",
		"utf8",
	);

	assert.equal(await isLocalModelProvider(authPath, "my-proxy"), true);
	assert.equal(await isLocalModelProvider(authPath, "openrouter"), false);
});

test("buildLocalModelWorkflowNotice names the configured model and the workflow", () => {
	const notice = buildLocalModelWorkflowNotice("ollama/gemma4:latest", "deepresearch");

	assert.ok(notice.includes("ollama/gemma4:latest"));
	assert.ok(notice.includes("/deepresearch"));
	assert.ok(notice.includes("feynman model set"));
});

test("--model accepts the names Pi resolves and keeps a thinking suffix, preferring a signed-in provider", async () => {
	const { resolveExplicitModelSpec } = await import("../src/pi/settings.js");
	const authPath = createAuthPath({ anthropic: { type: "api_key", key: "sk-ant-test" } });
	const runtime = await (await import("../src/model/registry.js")).createModelRuntime(authPath);
	assert.equal(resolveExplicitModelSpec("anthropic/claude-opus-5-5", runtime), "anthropic/claude-opus-5-5");
	assert.equal(resolveExplicitModelSpec("anthropic:claude-opus-5-5", runtime), "anthropic/claude-opus-5-5");
	assert.equal(resolveExplicitModelSpec("anthropic/claude-opus-5-5:high", runtime), "anthropic/claude-opus-5-5:high");
	assert.equal(resolveExplicitModelSpec("claude-opus-5-5", runtime), "anthropic/claude-opus-5-5");
	assert.match(resolveExplicitModelSpec("sonnet:high", runtime) ?? "", /^anthropic\/claude-sonnet-[^:]+:high$/);
	assert.equal(resolveExplicitModelSpec("no-such-model-xyz", runtime), undefined);
});
