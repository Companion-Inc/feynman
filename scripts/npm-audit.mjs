// `npm audit --omit=dev` that fails on every advisory except the ones below.
// Each exception names why it cannot be fixed here, what removes it, and the
// only install paths where it may appear.
// Usage: node scripts/npm-audit.mjs [--prefix <dir>]
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

// Advisories that cannot be fixed here, with why and what removes each.
// Pi 1.12.0 pins minimatch 11.0.13 exactly. `dependents` keeps this copy
// allowed only while Pi's pin is why it is installed, and `nodes` intentionally
// excludes `@isaacs/nonrecursive-glob-match` (which resolves to >= 1.1.11).
// Remove once Pi releases with minimatch >= 11.0.25.
const PINNED_MINIMATCH = {
	reason: "minimatch 11.0.13 pinned by Pi 1.12.0",
	nodes: /(^|\/)node_modules\/(@earendil-works\/pi-coding-agent\/node_modules\/)?minimatch$/,
	dependents: /(^|\/)node_modules\/@earendil-works\/pi-coding-agent$/,
	requires: /(^|\/)node_modules\/@earendil-works\/pi-coding-agent$/,
};
// pi-web-access 0.49.0 depends on linkedom ^0.16.0, which pulls css-select
// 5.2.2 -> css-what 6.2.2 (defuddle's linkedom 0.18.x resolves css-select 7 ->
// css-what 8.1.0 and is intentionally NOT matched here). Remove once
// pi-web-access updates linkedom to >= 0.18.13 (css-select 7 / css-what >= 8.1.0).
const PINNED_CSS_WHAT = {
	reason: "css-what 6.2.2 via pi-web-access 0.49.0 -> linkedom 0.16.x -> css-select 5.2.2",
	nodes: /(^|\/)node_modules\/(pi-web-access\/node_modules\/)?(linkedom\/node_modules\/)?(css-select\/node_modules\/)?css-what$/,
	dependents: /(^|\/)node_modules\/(pi-web-access\/node_modules\/)?(linkedom\/node_modules\/)?css-select$/,
	requires: /(^|\/)node_modules\/(pi-web-access\/node_modules\/)?(linkedom\/node_modules\/)?css-select$/,
};
// pi-web-access 0.49.0 pulls domutils 3.2.2 via linkedom ^0.16.0 (css-select
// 5.2.2 + htmlparser2 9.1.0) and defuddle 0.19.3 -> linkedom 0.18.x ->
// htmlparser2 10.1.0 (defuddle's linkedom 0.18.x -> css-select 7.0.0 resolves
// domutils 4.1.2 and is intentionally NOT matched here). Remove once
// pi-web-access updates linkedom/defuddle onto htmlparser2 >= 12 / domutils >= 4.1.0.
const PINNED_DOMUTILS = {
	reason: "domutils 3.2.2 via pi-web-access 0.49.0 -> linkedom 0.16.x / defuddle 0.19.3 -> htmlparser2 9/10 & css-select 5.2.2",
	nodes: /(^|\/)node_modules\/(pi-web-access\/node_modules\/)?((defuddle\/node_modules\/)?(linkedom\/node_modules\/)?htmlparser2\/node_modules\/|(linkedom\/node_modules\/)?css-select\/node_modules\/)?domutils$/,
	dependents: /(^|\/)node_modules\/(pi-web-access\/node_modules\/)?((defuddle\/node_modules\/)?(linkedom\/node_modules\/)?htmlparser2|(linkedom\/node_modules\/)?css-select)$/,
	requires: /(^|\/)node_modules\/(pi-web-access\/node_modules\/)?((defuddle\/node_modules\/)?(linkedom\/node_modules\/)?htmlparser2|(linkedom\/node_modules\/)?css-select)$/,
};
const ALLOWED_ADVISORIES = {
	"GHSA-p9q2-3w37-w9wr": PINNED_MINIMATCH,
	"GHSA-69rp-mmxg-f33g": PINNED_MINIMATCH,
	"GHSA-x3pc-7mcg-p4r2": PINNED_MINIMATCH,
	"GHSA-4x64-245j-54h4": PINNED_CSS_WHAT,
	"GHSA-2xp8-p559-r942": PINNED_CSS_WHAT,
	"GHSA-9j36-46c5-8qff": PINNED_CSS_WHAT,
	"GHSA-42h4-gpjh-8xhf": PINNED_DOMUTILS,
	"GHSA-qx47-vpjg-465w": PINNED_DOMUTILS,
	"GHSA-f3vc-4w2g-4762": PINNED_DOMUTILS,
	"GHSA-5pwf-qwq7-cwxj": PINNED_DOMUTILS,
	"GHSA-pvqx-4ghw-x6gp": PINNED_DOMUTILS,
	"GHSA-67qx-9g9r-35qr": PINNED_DOMUTILS,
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
