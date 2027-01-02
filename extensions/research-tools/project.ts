import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve as resolvePath } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec } from "../../metadata/commands.mjs";
import { resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";
import { openFeynmanPicker, type PickerItem } from "./picker.js";
import { buildProjectAgentsTemplate, buildSessionLogsReadme } from "./project-scaffold.js";

const ARTIFACT_DIRS = ["papers", "outputs", "experiments", "notes"];
const ARTIFACT_EXTS = new Set([".md", ".tex", ".pdf", ".py", ".csv", ".json", ".html", ".txt", ".log"]);

const pathExists = (path: string) => stat(path).then(() => true, () => false);
const formatSize = (bytes: number, lang: FeynmanLanguage) => {
	if (bytes < 1024) return `${bytes}B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
	const value = (bytes / (1024 * 1024)).toFixed(1);
	return `${lang === "pt-BR" ? value.replace(".", ",") : value}MB`;
};

const formatRelativeAge = (mtimeMs: number, lang: FeynmanLanguage): string => {
	if (!mtimeMs) return "";
	const seconds = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
	if (seconds < 60) return t("now", "agora", lang);
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return t(`${minutes}m ago`, `há ${minutes}min`, lang);
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return t(`${hours}h ago`, `há ${hours}h`, lang);
	const days = Math.floor(hours / 24);
	return t(`${days}d ago`, `há ${days}d`, lang);
};

type ArtifactEntry = {
	path: string;
	dir: string;
	title: string;
	sizeLabel: string;
	ageLabel: string;
	mtime: number;
};

async function collectArtifacts(cwd: string, lang: FeynmanLanguage): Promise<ArtifactEntry[]> {
	const items: ArtifactEntry[] = [];
	const walk = async (dir: string, current: string): Promise<void> => {
		const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
		for (const entry of entries) {
			const full = join(current, entry.name);
			if (entry.isDirectory()) {
				await walk(dir, full);
			} else if (ARTIFACT_EXTS.has(entry.name.slice(entry.name.lastIndexOf(".")))) {
				const rel = relative(cwd, full);
				const head = await readFile(full, "utf8").then((c) => c.slice(0, 240)).catch(() => "");
				const title = head.match(/^#\s+(.+)/m)?.[1]?.trim() ?? "";
				const info = await stat(full).catch(() => null);
				const mtime = info?.mtimeMs ?? 0;
				items.push({
					path: rel,
					dir,
					title,
					sizeLabel: info ? formatSize(info.size, lang) : "",
					ageLabel: formatRelativeAge(mtime, lang),
					mtime,
				});
			}
		}
	};
	for (const dir of ARTIFACT_DIRS) {
		const dirPath = resolvePath(cwd, dir);
		if (await pathExists(dirPath)) await walk(dir, dirPath);
	}
	return items.sort((a, b) => {
		const dirDiff = ARTIFACT_DIRS.indexOf(a.dir) - ARTIFACT_DIRS.indexOf(b.dir);
		return dirDiff !== 0 ? dirDiff : b.mtime - a.mtime;
	});
}

export function registerInitCommand(pi: ExtensionAPI): void {
	pi.registerCommand("init", {
		description: getExtensionCommandSpec("init", "en")?.description ?? "Initialize AGENTS.md and session-log folders for a research project.",
		handler: async (_args, ctx) => {
			const lang = resolveActiveLanguage();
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
					await writeFile(full, build(), "utf8");
					created.push(rel);
				}
			}
			const createdMsg = created.length > 0
				? t(`created: ${created.join(", ")}`, `Arquivos criados: ${created.join(", ")}`, lang)
				: t("created: nothing", "Nenhum arquivo criado", lang);
			const skippedMsg = skipped.length > 0
				? t(`; kept existing: ${skipped.join(", ")}`, `. Arquivos preservados: ${skipped.join(", ")}`, lang)
				: "";
			ctx.ui.notify(`${createdMsg}${skippedMsg}`, "info");
		},
	});
}

export function registerOutputsCommand(pi: ExtensionAPI): void {
	pi.registerCommand("outputs", {
		description: getExtensionCommandSpec("outputs", "en")?.description ?? "Browse all research artifacts (papers, outputs, experiments, notes).",
		handler: async (_args, ctx) => {
			const lang = resolveActiveLanguage();
			const artifacts = await collectArtifacts(ctx.cwd, lang);
			if (artifacts.length === 0) {
				return ctx.ui.notify(
					t(
						"No artifacts found. Use /lit, /draft, /review, or /deepresearch to create some.",
						"Nenhum arquivo de pesquisa encontrado. Use /lit, /draft, /review ou /deepresearch para gerar resultados.",
						lang,
					),
					"info",
				);
			}
			const items: PickerItem<ArtifactEntry>[] = artifacts.map((entry) => {
				const meta = [entry.sizeLabel, entry.ageLabel].filter(Boolean).join(" · ");
				return {
					value: entry,
					label: entry.path,
					description: entry.title || undefined,
					badge: meta || undefined,
					group: `${entry.dir}/`,
					detail: `${entry.path}${entry.title ? ` — ${entry.title}` : ""}${meta ? `\n${meta}` : ""}`,
				};
			});
			const match = await openFeynmanPicker<ArtifactEntry>(ctx, {
				title: t(`Artifacts (${artifacts.length})`, `Arquivos de pesquisa (${artifacts.length})`, lang),
				subtitle: t("Select a file to insert a read prompt into the editor.", "Escolha um arquivo para inserir o pedido de leitura no editor.", lang),
				items,
				lang,
			});
			if (match) ctx.ui.setEditorText(t(`read ${match.path}`, `Leia ${match.path}`, lang));
		},
	});
}
