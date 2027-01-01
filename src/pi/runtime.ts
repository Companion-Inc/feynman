import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, resolve, win32 } from "node:path";

import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { MERMAID_FALLBACK_PATHS, PANDOC_FALLBACK_PATHS, resolveBrowser, resolveExecutable, type ResolvedExecutables } from "../system/executables.js";
import { getPostHogChildEnv } from "../telemetry/posthog.js";

export const BUNDLED_PI_PACKAGES = ["pi-subagents", "pi-web-access", "pi-docparser", "pi-btw"] as const;
export const WINDOWS_BASH_MISSING_NOTICE =
	"No Bash found: Feynman runs shell commands with Bash, so they will fail. Install Git for Windows (https://git-scm.com/download/win), or set shellPath in ~/.feynman/agent/settings.json to another bash.exe.";
export const getWindowsBashMissingNotice = (lang = resolveActiveLanguage()): string =>
	t(
		WINDOWS_BASH_MISSING_NOTICE,
		"O Bash não foi encontrado. Sem ele, os comandos de shell do Feynman falharão. Instale o Git para Windows (https://git-scm.com/download/win) ou defina shellPath em ~/.feynman/agent/settings.json com o caminho de outro bash.exe.",
		lang,
	);

export type PiRuntimeOptions = {
	appRoot: string;
	workingDir: string;
	sessionDir: string;
	feynmanAgentDir: string;
	feynmanVersion?: string;
	mode?: "text" | "json" | "rpc";
	thinkingLevel?: string;
	explicitModelSpec?: string;
	resumeRecentSession?: boolean;
	piArgs?: string[];
	oneShotPrompt?: string;
	initialPrompt?: string;
	preLaunchNotice?: string;
};

export function resolvePackageRoot(appRoot: string, packageName: string): string | undefined {
	return (createRequire(resolve(appRoot, "package.json")).resolve.paths(packageName) ?? [])
		.map((dir) => resolve(dir, packageName))
		.find((root) => existsSync(resolve(root, "package.json")));
}

export function resolvePiCliPath(appRoot: string): string | undefined {
	const piRoot = resolvePackageRoot(appRoot, "@earendil-works/pi-coding-agent");
	if (!piRoot) return undefined;
	const bin = (JSON.parse(readFileSync(resolve(piRoot, "package.json"), "utf8")) as { bin?: Record<string, string> }).bin?.pi;
	return bin ? resolve(piRoot, bin) : undefined;
}

export function getFeynmanPackageSources(appRoot: string): string[] {
	return [appRoot, ...BUNDLED_PI_PACKAGES.map((pkg) => resolvePackageRoot(appRoot, pkg)).filter((r): r is string => Boolean(r))];
}

export const getFeynmanCommandShimDir = (feynmanAgentDir: string): string => resolve(dirname(feynmanAgentDir), "bin");
export const getFeynmanCliBinPath = (appRoot: string): string => resolve(appRoot, "bin", "feynman.js");

export function ensureFeynmanCommandShim(appRoot: string, feynmanAgentDir: string): string {
	const shimDir = getFeynmanCommandShimDir(feynmanAgentDir);
	const shimPath = resolve(shimDir, "feynman");
	const quotedBin = `'${getFeynmanCliBinPath(appRoot).replaceAll("'", "'\\''")}'`;
	const script = [
		"#!/bin/sh",
		'FEYNMAN_NODE="${FEYNMAN_NODE_EXECUTABLE:-node}"',
		'FEYNMAN_BIN="${FEYNMAN_BIN_PATH:-}"',
		'if [ -z "$FEYNMAN_BIN" ]; then',
		`\tFEYNMAN_BIN=${quotedBin}`,
		"fi",
		'exec "$FEYNMAN_NODE" "$FEYNMAN_BIN" "$@"',
		"",
	].join("\n");
	mkdirSync(shimDir, { recursive: true });
	writeFileSync(shimPath, script, { encoding: "utf8", mode: 0o755 });
	chmodSync(shimPath, 0o755);
	return shimPath;
}

export function ensureFeynmanWorkspaceScaffold(workingDir: string, createDirectory: typeof mkdirSync = mkdirSync): boolean {
	for (const relPath of ["outputs/.plans", "outputs/.drafts", "papers", "notes"]) {
		try {
			createDirectory(resolve(workingDir, relPath), { recursive: true });
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "EACCES" || code === "EPERM" || code === "EROFS") return false;
			throw error;
		}
	}
	return true;
}

export function validatePiInstallation(appRoot: string): string[] {
	const missing: string[] = [];
	const piCliPath = resolvePiCliPath(appRoot);
	if (!piCliPath || !existsSync(piCliPath)) missing.push("@earendil-works/pi-coding-agent");
	for (const pkg of BUNDLED_PI_PACKAGES) if (!resolvePackageRoot(appRoot, pkg)) missing.push(pkg);
	for (const path of [resolve(appRoot, "extensions", "research-tools.ts"), resolve(appRoot, "prompts")]) {
		if (!existsSync(path)) missing.push(path);
	}
	return missing;
}

export function buildPiArgs(options: PiRuntimeOptions): string[] {
	const systemPromptPath = resolve(options.appRoot, ".feynman", "SYSTEM.md");
	return [
		"--session-dir", options.sessionDir,
		...(existsSync(systemPromptPath) ? ["--system-prompt", systemPromptPath] : []),
		...(options.mode ? ["--mode", options.mode] : []),
		...(options.explicitModelSpec ? ["--model", options.explicitModelSpec] : []),
		...(options.thinkingLevel ? ["--thinking", options.thinkingLevel] : []),
		...(options.resumeRecentSession ? ["--continue"] : []),
		...(options.piArgs ?? []),
		...(options.oneShotPrompt ? ["-p", "--", options.oneShotPrompt] : options.initialPrompt ? ["--", options.initialPrompt] : []),
	];
}

export function findWindowsBash(
	env: NodeJS.ProcessEnv = process.env,
	exists: (path: string) => boolean = existsSync,
): { path: string; addDir?: string } | undefined {
	const pathDirs = (env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
	const known = [env.ProgramFiles, env["ProgramFiles(x86)"]].filter((d): d is string => Boolean(d)).map((d) => win32.join(d, "Git", "bin", "bash.exe"));
	const found = [...known, ...pathDirs.map((d) => win32.join(d, "bash.exe"))].find(exists);
	if (found) return { path: found };
	const gitRoots = [
		...pathDirs.filter((d) => exists(win32.join(d, "git.exe"))).flatMap((d) => [win32.dirname(d), win32.dirname(win32.dirname(d))]),
		...(env.LOCALAPPDATA ? [win32.join(env.LOCALAPPDATA, "Programs", "Git")] : []),
	];
	for (const root of gitRoots) {
		const bash = win32.join(root, "bin", "bash.exe");
		if (exists(bash)) return { path: bash, addDir: win32.join(root, "bin") };
	}
	return undefined;
}

export function buildPiEnv(options: PiRuntimeOptions, executables?: ResolvedExecutables): NodeJS.ProcessEnv {
	const binPath = [getFeynmanCommandShimDir(options.feynmanAgentDir), resolve(options.appRoot, "node_modules", ".bin")].join(delimiter);
	return {
		...process.env,
		PATH: [binPath, process.env.PATH ?? "", process.platform === "win32" ? findWindowsBash()?.addDir : undefined].filter(Boolean).join(delimiter),
		FEYNMAN_VERSION: options.feynmanVersion,
		FEYNMAN_NODE_EXECUTABLE: process.execPath,
		FEYNMAN_BIN_PATH: getFeynmanCliBinPath(options.appRoot),
		PI_CODING_AGENT_DIR: options.feynmanAgentDir,
		PANDOC_PATH: process.env.PANDOC_PATH ?? executables?.pandoc ?? resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS),
		PI_SKIP_VERSION_CHECK: process.env.PI_SKIP_VERSION_CHECK ?? "1",
		MERMAID_CLI_PATH: process.env.MERMAID_CLI_PATH ?? executables?.mermaid ?? resolveExecutable("mmdc", MERMAID_FALLBACK_PATHS),
		PUPPETEER_EXECUTABLE_PATH: process.env.PUPPETEER_EXECUTABLE_PATH ?? executables?.browser ?? resolveBrowser(),
		...getPostHogChildEnv(),
	};
}
