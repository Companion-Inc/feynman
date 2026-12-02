// Give each test process its own temp root and remove it on exit, so homes
// created with mkdtempSync(tmpdir()) do not pile up in the system temp dir.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "feynman-test-"));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = root;
// CLI runs spawned by tests must not report usage telemetry, and host opt-outs
// or provider credentials must not make unit tests depend on the developer's shell.
process.env.FEYNMAN_TELEMETRY = "off";
delete process.env.DO_NOT_TRACK;
for (const key of [
	"ANTHROPIC_API_KEY",
	"ANTHROPIC_OAUTH_TOKEN",
	"OPENAI_API_KEY",
	"GEMINI_API_KEY",
	"GOOGLE_API_KEY",
	"OPENROUTER_API_KEY",
	"OPENCODE_API_KEY",
	"OPENCODE_ZEN_API_KEY",
	"MINIMAX_API_KEY",
	"KIMI_API_KEY",
	"XAI_API_KEY",
	"GROQ_API_KEY",
	"MISTRAL_API_KEY",
	"CEREBRAS_API_KEY",
	"ZAI_API_KEY",
	"DEEPSEEK_API_KEY",
	"HF_TOKEN",
	"GITHUB_TOKEN",
	"COPILOT_GITHUB_TOKEN",
]) {
	delete process.env[key];
}
process.on("exit", () => {
	try {
		rmSync(root, { recursive: true, force: true });
	} catch {}
});
