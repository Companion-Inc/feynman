// `npm audit --omit=dev` that fails on every advisory except the ones below.
// Each exception names why it cannot be fixed here, what removes it, and the
// only install paths where it may appear.
// Usage: node scripts/npm-audit.mjs [--prefix <dir>]
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

// Advisories that cannot be fixed here, with why and what removes each.
// Pi 1.7.0 and pi-mcp 1.7.0 pin cross-spawn 7.0.6 exactly, so npm hoists that
// copy and the MCP SDK's ^7.0.5 dedupes onto it. Pi 1.7.0 also pins minimatch
// 11.0.3 exactly. `dependents` keeps each copy allowed only while Pi's pin is
// why it is installed. Remove once Pi releases with cross-spawn >= 7.1.0 and
// minimatch >= 11.0.8.
const PINNED_CROSS_SPAWN = {
	reason: "cross-spawn 7.0.6 pinned by Pi 1.7.0",
	nodes: /(^|\/)node_modules\/(@earendil-works\/pi-(coding-agent|mcp)\/node_modules\/)?cross-spawn$/,
	dependents: /(^|\/)node_modules\/(@earendil-works\/pi-(coding-agent|mcp)|@modelcontextprotocol\/sdk)$/,
	requires: /(^|\/)node_modules\/@earendil-works\/pi-(coding-agent|mcp)$/,
};
const PINNED_MINIMATCH = {
	reason: "minimatch 11.0.3 pinned by Pi 1.7.0",
	nodes: /(^|\/)node_modules\/(@earendil-works\/pi-coding-agent\/node_modules\/)?minimatch$/,
	dependents: /(^|\/)node_modules\/@earendil-works\/pi-coding-agent$/,
	requires: /(^|\/)node_modules\/@earendil-works\/pi-coding-agent$/,
};
const ALLOWED_ADVISORIES = {
	"GHSA-ghv9-86vm-4v8m": PINNED_CROSS_SPAWN,
	"GHSA-cf2h-pxjq-68xw": PINNED_MINIMATCH,
	"GHSA-c859-jr93-m5j4": PINNED_MINIMATCH,
	"GHSA-hqmv-qgp3-jx75": PINNED_MINIMATCH,
};

// Run npm inside the target prefix directory so `npm audit` and `npm query`
// report matching `node_modules/...` locations (npm 12 computes `audit` node
// paths relative to cwd when `--prefix` points elsewhere).
const npmArgs = [];
let targetCwd = process.cwd();
const rawArgs = process.argv.slice(2);
for (let i = 0; i < rawArgs.length; i += 1) {
	const arg = rawArgs[i];
	if (arg === "--prefix" && rawArgs[i + 1]) {
		targetCwd = resolve(rawArgs[i + 1]);
		i += 1;
	} else if (arg.startsWith("--prefix=")) {
		targetCwd = resolve(arg.slice("--prefix=".length));
	} else {
		npmArgs.push(arg);
	}
}
try {
	targetCwd = realpathSync(targetCwd);
} catch {}

function canonicalNodeLocation(location) {
	const normalized = String(location).replaceAll("\\", "/");
	const index = normalized.indexOf("node_modules/");
	return index >= 0 ? normalized.slice(index) : normalized;
}

const result = spawnSync("npm", ["audit", "--omit=dev", "--json", ...npmArgs], {
	cwd: targetCwd,
	encoding: "utf8",
	shell: process.platform === "win32",
	stdio: ["ignore", "pipe", "inherit"],
});
let report;
try {
	report = JSON.parse(result.stdout);
} catch {
	console.error(`npm audit did not return JSON (exit ${result.status}).`);
	process.exit(1);
}

// Maps each installed copy of `name` to the locations of the packages that depend on it.
function dependentsOf(name) {
	const query = spawnSync("npm", ["query", `#${name}`, ...npmArgs], {
		cwd: targetCwd,
		encoding: "utf8",
		shell: process.platform === "win32",
		stdio: ["ignore", "pipe", "inherit"],
	});
	return new Map(
		JSON.parse(query.stdout).map((node) => [
			canonicalNodeLocation(node.location),
			(node.from ?? []).map(canonicalNodeLocation),
		]),
	);
}

const blocking = [];
const allowed = new Set();
for (const [name, vulnerability] of Object.entries(report.vulnerabilities ?? {})) {
	const nodes = (vulnerability.nodes ?? []).map(canonicalNodeLocation);
	// Entries whose `via` is only package names inherit an advisory listed on another entry.
	for (const via of vulnerability.via.filter((entry) => typeof entry === "object")) {
		const id = String(via.url ?? "").split("/").pop();
		const exception = ALLOWED_ADVISORIES[id];
		const dependents = exception?.dependents ? dependentsOf(name) : undefined;
		const scoped = (node) => {
			const from = dependents?.get(node);
			return (
				exception.nodes.test(node) &&
				(!dependents ||
					(from?.length > 0 &&
						from.every((location) => exception.dependents.test(location)) &&
						from.some((location) => exception.requires.test(location))))
			);
		};
		if (exception && nodes.length > 0 && nodes.every(scoped)) {
			allowed.add(`${id} (${exception.reason})`);
		} else {
			blocking.push(`${name}: ${via.title} ${via.url} [${via.severity}] at ${nodes.join(", ")}`);
		}
	}
}

for (const entry of allowed) console.log(`allowed: ${entry}`);
if (blocking.length > 0) {
	console.error(`npm audit found ${blocking.length} blocking advisories:\n${blocking.join("\n")}`);
	process.exit(1);
}
console.log("npm audit: no blocking advisories");
