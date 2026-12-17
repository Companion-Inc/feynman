// Usage: node scripts/check-omp-rpc.mjs [path/to/omp] [path/to/Feynman package]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const omp = process.argv[2] ? resolve(process.argv[2]) : "omp";
const appRoot = resolve(process.argv[3] ?? join(import.meta.dirname, ".."));
const home = mkdtempSync(join(tmpdir(), "feynman-omp-rpc-"));
const cwd = join(home, "project");
const agentDir = join(home, ".omp", "agent");
const probe = join(home, "probe.ts");
const toolsFile = join(cwd, "registered-tools.json");
const env = {
	PATH: process.env.PATH,
	SystemRoot: process.env.SystemRoot,
	HOME: home,
	USERPROFILE: home,
	FEYNMAN_TELEMETRY: "off",
	OPENAI_API_KEY: "feynman-omp-rpc-check",
	OPENAI_BASE_URL: "http://127.0.0.1:1/v1",
};

function run(args, input) {
	const result = spawnSync(omp, args, { cwd, env, input, encoding: "utf8", timeout: 60_000 });
	if (result.error) throw result.error;
	assert.equal(result.status, 0, result.stderr || result.stdout);
	return result;
}

try {
	mkdirSync(cwd);
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "config.yml"), 'startup:\n  checkUpdate: false\nmarketplace:\n  autoUpdate: "off"\n');
	writeFileSync(probe, `import { writeFileSync } from "node:fs";
export default function probe(pi) {
	pi.on("session_start", () => {
		const tools = pi.getAllTools().map(({ name, description }) => ({ name, description }));
		writeFileSync("registered-tools.json", JSON.stringify(tools));
	});
}
`);
	run(["plugin", "link", appRoot]);
	const launch = ["--mode", "rpc", "--no-session", "--model", "openai/gpt-5.2", "-e", probe];
	const request = JSON.stringify({ id: "commands", type: "get_available_commands" });
	const { stdout, stderr } = run(launch, `${request}\n`);
	assert.equal(stderr.trim(), "", stderr);
	const messages = stdout.trim().split("\n").map((line) => JSON.parse(line));
	const response = messages.find(({ id }) => id === "commands");
	assert.ok(response?.success, "OMP did not return the command list");
	const commands = new Map(response.data.commands.map((command) => [command.name, command]));
	for (const name of ["lit", "deepresearch", "feynman-help", "feynman-tools"]) {
		assert.ok(commands.has(name), `missing /${name}`);
	}
	assert.equal(commands.get("lit").input?.hint, "<topic-or-lab-or-author>");
	assert.equal(commands.get("deepresearch").input?.hint, "<topic>");
	const tools = new Map(JSON.parse(readFileSync(toolsFile, "utf8")).map(({ name, description }) => [name, description]));
	for (const name of ["feynman_science_database_search", "hf_repo_read_file", "alpha_annotate_paper"]) {
		assert.ok(tools.has(name), `missing ${name}`);
	}
	for (const name of ["feynman-researcher", "feynman-verifier", "feynman-reviewer"]) {
		assert.ok(tools.get("task")?.includes(name), `missing task agent ${name}`);
	}
	console.log("OMP RPC ok: research workflows and tools registered");
} finally {
	rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
