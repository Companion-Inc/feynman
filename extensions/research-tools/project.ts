import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve as resolvePath } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec } from "../../metadata/commands.mjs";
import { buildProjectAgentsTemplate, buildSessionLogsReadme } from "./project-scaffold.js";

const ARTIFACT_DIRS = ["papers", "outputs", "experiments", "notes"];
const ARTIFACT_EXTS = new Set([".md", ".tex", ".pdf", ".py", ".csv", ".json", ".html", ".txt", ".log"]);

const pathExists = (path: string) => stat(path).then(() => true, () => false);
const formatSize = (bytes: number) => (bytes < 1024 ? `${bytes}B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)}KB` : `${(bytes / (1024 * 1024)).toFixed(1)}MB`);

async function collectArtifacts(cwd: string): Promise<{ label: string; path: string }[]> {
	const items: { label: string; path: string; mtime: number }[] = [];
	const walk = async (current: string): Promise<void> => {
		const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
		for (const entry of entries) {
			const full = join(current, entry.name);
			if (entry.isDirectory()) {
				await walk(full);
			} else if (ARTIFACT_EXTS.has(entry.name.slice(entry.name.lastIndexOf(".")))) {
				const rel = relative(cwd, full);
				const head = await readFile(full, "utf8").then((c) => c.slice(0, 200)).catch(() => "");
				const title = head.match(/^#\s+(.+)/m)?.[1]?.trim() ?? "";
				const info = await stat(full).catch(() => null);
				items.push({ label: `${rel}${title ? ` — ${title}` : ""}  (${info ? formatSize(info.size) : ""})`, path: rel, mtime: info?.mtimeMs ?? 0 });
			}
		}
	};
	for (const dir of ARTIFACT_DIRS) {
		const dirPath = resolvePath(cwd, dir);
		if (await pathExists(dirPath)) await walk(dirPath);
	}
	return items.sort((a, b) => b.mtime - a.mtime);
}

export function registerInitCommand(
	pi: Pick<ExtensionAPI, "registerCommand">,
	{ logCommandAvailable = true } = {},
): void {
	pi.registerCommand("init", {
		description: getExtensionCommandSpec("init")?.description ?? "Initialize AGENTS.md and session-log folders for a research project.",
		handler: async (_args, ctx) => {
			await mkdir(resolvePath(ctx.cwd, "notes", "session-logs"), { recursive: true });
			const created: string[] = [];
			const skipped: string[] = [];
			for (const [rel, build] of [
				["AGENTS.md", buildProjectAgentsTemplate],
				["notes/session-logs/README.md", buildSessionLogsReadme],
			] as const) {
				const full = resolvePath(ctx.cwd, rel);
				if (await pathExists(full)) skipped.push(rel);
				else {
					await writeFile(full, build(logCommandAvailable), "utf8");
					created.push(rel);
				}
			}
			ctx.ui.notify(
				`${created.length > 0 ? `created: ${created.join(", ")}` : "created: nothing"}${skipped.length > 0 ? `; kept existing: ${skipped.join(", ")}` : ""}`,
				"info",
			);
		},
	});
}

export function registerOutputsCommand(
	pi: Pick<ExtensionAPI, "registerCommand">,
	{ workflowExamples = "/lit, /draft, /review, or /deepresearch" } = {},
): void {
	pi.registerCommand("outputs", {
		description: "Browse all research artifacts (papers, outputs, experiments, notes).",
		handler: async (_args, ctx) => {
			const items = await collectArtifacts(ctx.cwd);
			if (items.length === 0) return ctx.ui.notify(`No artifacts found. Use ${workflowExamples} to create some.`, "info");
			const selected = await ctx.ui.select(`Artifacts (${items.length})`, items.map((i) => i.label));
			const match = selected ? items.find((i) => i.label === selected) : undefined;
			if (match) ctx.ui.setEditorText(`read ${match.path}`);
		},
	});
}
