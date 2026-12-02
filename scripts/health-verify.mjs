#!/usr/bin/env node
// Full repository health verification gate: typecheck, build, tests (with docs
// parity), architecture check, root & website audits, Pi RPC boot, package
// budget, and website lint/typecheck/build.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
const skipWebsite = process.argv.includes("--skip-website");
const skipTests = process.argv.includes("--skip-tests");

function parseNodeVersion(version) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
	return match ? match.slice(1, 4).map(Number) : [0, 0, 0];
}

function versionGte(actual, minimum) {
	for (let i = 0; i < 3; i += 1) {
		if (actual[i] !== minimum[i]) return actual[i] > minimum[i];
	}
	return true;
}

function resolveWebsiteNodeDir() {
	const minWebsiteNode = [22, 23, 4];
	if (versionGte(parseNodeVersion(process.version), minWebsiteNode)) {
		return undefined;
	}
	const candidates = [
		join(homedir(), ".local", "opt", "node-v24.21.0-darwin-arm64", "bin"),
		join(homedir(), ".local", "opt", "node-v24.21.0-linux-x64", "bin"),
	];
	for (const binDir of candidates) {
		const nodePath = join(binDir, "node");
		if (!existsSync(nodePath)) continue;
		const probe = spawnSync(nodePath, ["-v"], { encoding: "utf8" });
		if (probe.status === 0 && versionGte(parseNodeVersion(probe.stdout), minWebsiteNode)) {
			return binDir;
		}
	}
	return null;
}

function cleanEnv(extraPathDir) {
	const env = { ...process.env, FEYNMAN_TELEMETRY: "off" };
	delete env.DO_NOT_TRACK;
	if (extraPathDir) {
		env.PATH = `${extraPathDir}:${env.PATH ?? ""}`;
	}
	return env;
}

function runStep(label, command, args, options = {}) {
	console.log(`\n==> ${label}`);
	const result = spawnSync(command, args, {
		cwd: options.cwd ?? repoRoot,
		env: options.env ?? cleanEnv(),
		stdio: "inherit",
	});
	if (result.status !== 0) {
		throw new Error(`${label} failed with exit code ${result.status ?? "unknown"}`);
	}
}

runStep("Typecheck", npmBin, ["run", "typecheck"]);
runStep("Build", npmBin, ["run", "build"]);
if (!skipTests) {
	runStep("Unit & parity tests", npmBin, ["test"]);
}
runStep("Architecture check", npmBin, ["run", "architecture:check"]);
runStep("Root npm audit", process.execPath, ["scripts/npm-audit.mjs"]);
runStep("Pi RPC boot check", process.execPath, ["scripts/check-pi-rpc.mjs"]);

const packDir = mkdtempSync(join(tmpdir(), "feynman-health-pack-"));
try {
	console.log("\n==> Package budget check");
	const pack = spawnSync(npmBin, ["pack", "--json", "--pack-destination", packDir], {
		cwd: repoRoot,
		env: cleanEnv(),
		encoding: "utf8",
	});
	if (pack.status !== 0) {
		process.stderr.write(pack.stderr);
		throw new Error(`npm pack failed with exit code ${pack.status ?? "unknown"}`);
	}
	const tarballName = readdirSync(packDir).find((name) => name.endsWith(".tgz"));
	if (!tarballName) {
		throw new Error("npm pack did not produce a .tgz archive");
	}
	const tarballPath = join(packDir, tarballName);
	const packJsonPath = join(packDir, "pack.json");
	writeFileSync(packJsonPath, pack.stdout, "utf8");
	runStep("Verify package budget", process.execPath, ["scripts/verify-package-budget.mjs", packJsonPath, tarballPath]);
} finally {
	rmSync(packDir, { recursive: true, force: true });
}

if (!skipWebsite) {
	const websiteNodeDir = resolveWebsiteNodeDir();
	if (websiteNodeDir === null) {
		throw new Error(
			`Website checks require Node >=22.23.4 (current: ${process.version}). Run with Node 24 or pass --skip-website.`,
		);
	}
	const websiteEnv = cleanEnv(websiteNodeDir);
	const websiteDir = join(repoRoot, "website");
	runStep("Website lint", npmBin, ["run", "lint"], { cwd: websiteDir, env: websiteEnv });
	runStep("Website typecheck", npmBin, ["run", "typecheck"], { cwd: websiteDir, env: websiteEnv });
	runStep("Website build", npmBin, ["run", "build"], { cwd: websiteDir, env: websiteEnv });
	runStep("Website npm audit (full)", npmBin, ["audit"], { cwd: websiteDir, env: websiteEnv });
}

console.log("\n[feynman:health-verify] all checks passed");
