import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname } from "node:path";

const isWindows = process.platform === "win32";
const isLinux = process.platform === "linux";
const programFiles = process.env.PROGRAMFILES ?? "C:\\Program Files";
const localAppData = process.env.LOCALAPPDATA ?? "";

export const PANDOC_FALLBACK_PATHS = isWindows ? [`${programFiles}\\Pandoc\\pandoc.exe`] : ["/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc"];
export const BREW_FALLBACK_PATHS = isWindows ? [] : ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];
export const MERMAID_FALLBACK_PATHS = isWindows ? [] : ["/opt/homebrew/bin/mmdc", "/usr/local/bin/mmdc"];
export const BROWSER_COMMANDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
export const BROWSER_FALLBACK_PATHS = isWindows
	? [
			`${programFiles}\\Google\\Chrome\\Application\\chrome.exe`,
			`${programFiles} (x86)\\Google\\Chrome\\Application\\chrome.exe`,
			`${localAppData}\\Google\\Chrome\\Application\\chrome.exe`,
			`${programFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
			`${programFiles} (x86)\\Microsoft\\Edge\\Application\\msedge.exe`,
			`${programFiles}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
			`${localAppData}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
		]
	: isLinux
		? ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge", "/usr/bin/brave-browser", "/opt/google/chrome/chrome"]
		: ["/Applications", `${homedir()}/Applications`].flatMap((dir) => [
				`${dir}/Google Chrome.app/Contents/MacOS/Google Chrome`,
				`${dir}/Chromium.app/Contents/MacOS/Chromium`,
				`${dir}/Brave Browser.app/Contents/MacOS/Brave Browser`,
				`${dir}/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`,
			]);

const parseExecutablePath = (stdout: string): string | undefined => stdout.trim().split(/\r?\n/)[0] || undefined;
const lookupCommand = (name: string): [string, string[]] => (isWindows ? ["cmd", ["/c", `where ${name}`]] : ["sh", ["-c", `command -v ${name}`]]);

export function resolveExecutable(name: string, fallbackPaths: string[] = []): string | undefined {
	const fallback = fallbackPaths.find((c) => existsSync(c));
	if (fallback) return fallback;
	const [cmd, args] = lookupCommand(name);
	const result = spawnSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, PATH: process.env.PATH ?? "" } });
	return result.status === 0 ? parseExecutablePath(result.stdout) : undefined;
}

export async function resolveExecutableAsync(name: string, fallbackPaths: string[] = []): Promise<string | undefined> {
	const fallback = fallbackPaths.find((c) => existsSync(c));
	if (fallback) return fallback;
	const [cmd, args] = lookupCommand(name);
	return new Promise((resolvePromise) => {
		execFile(cmd, args, { encoding: "utf8", env: { ...process.env, PATH: process.env.PATH ?? "" } }, (_error, stdout) => {
			resolvePromise(parseExecutablePath(stdout ?? ""));
		});
	});
}

export type BrowserLookupOptions = {
	fallbackPaths?: string[];
	fileExists?: (path: string) => boolean;
	resolveCommand?: (name: string) => string | undefined;
};

export function resolveBrowser({
	fallbackPaths = BROWSER_FALLBACK_PATHS,
	fileExists = existsSync,
	resolveCommand = (name) => resolveExecutable(name),
}: BrowserLookupOptions = {}): string | undefined {
	return fallbackPaths.find(fileExists) ?? BROWSER_COMMANDS.map(resolveCommand).find(Boolean);
}

export async function resolveBrowserAsync(): Promise<string | undefined> {
	return BROWSER_FALLBACK_PATHS.find((c) => existsSync(c)) ?? (await Promise.all(BROWSER_COMMANDS.map((n) => resolveExecutableAsync(n)))).find(Boolean);
}

export type ResolvedExecutables = { pandoc: string | undefined; mermaid: string | undefined; browser: string | undefined };

export async function resolveAllExecutables(): Promise<ResolvedExecutables> {
	const [pandoc, mermaid, browser] = await Promise.all([
		resolveExecutableAsync("pandoc", PANDOC_FALLBACK_PATHS),
		resolveExecutableAsync("mmdc", MERMAID_FALLBACK_PATHS),
		resolveBrowserAsync(),
	]);
	return { pandoc, mermaid, browser };
}

export function getPathWithCurrentNode(pathValue = process.env.PATH ?? ""): string {
	const nodeDir = dirname(process.execPath);
	return pathValue.split(delimiter).filter(Boolean).includes(nodeDir) ? pathValue : `${nodeDir}${delimiter}${pathValue}`;
}
