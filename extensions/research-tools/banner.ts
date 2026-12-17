import { execSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { cpus, homedir, totalmem } from "node:os";
import { resolve as resolvePath } from "node:path";

import { APP_ROOT, FEYNMAN_AGENT_LOGO, FEYNMAN_VERSION } from "./shared.js";

export type ResearchWorkflow = { name: string; description: string };
export type BannerCache = { agentSummaryPromise?: Promise<{ agents: string[]; chains: string[] }> };
export type BannerContext = {
	cwd: string;
	model?: { provider: string; id: string } | undefined;
	sessionManager: {
		getBranch(): readonly { type: string; provider?: string; modelId?: string; message?: unknown }[];
		getSessionName(): string | undefined;
		getSessionId(): string;
	};
};
export type BannerTheme = {
	fg(color: "borderMuted" | "accent" | "dim" | "text", text: string): string;
	bold(text: string): string;
};
export type BannerWidth = {
	visibleWidth(text: string): number;
	truncateToWidth(text: string, width: number, ellipsis: string): string;
};

type SystemResources = { cpu: string; cores: number; ramTotal: string; ramFree: string; gpu: string | null; docker: boolean };
const DESC_PREFIXES = ["run a ", "run an ", "set up a ", "build a ", "build the ", "turn ", "design the ", "produce a ", "compare ", "simulate ", "inspect ", "write a ", "plan or execute a ", "prepare a "];
let cachedResources: SystemResources | null = null;

function formatHeaderPath(path: string): string {
	const home = homedir();
	return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

const shortDescription = (desc: string) => {
	const prefix = DESC_PREFIXES.find((p) => desc.toLowerCase().startsWith(p));
	return prefix ? desc.slice(prefix.length) : desc;
};

function wrapWords(text: string, maxW: number, { visibleWidth, truncateToWidth }: BannerWidth): string[] {
	const lines: string[] = [];
	let current = "";
	for (let word of text.split(" ")) {
		if (visibleWidth(word) > maxW) {
			if (current) lines.push(current);
			current = "";
			word = truncateToWidth(word, maxW, maxW > 3 ? "…" : "");
		}
		const candidate = current ? `${current} ${word}` : word;
		if (current && visibleWidth(candidate) > maxW) {
			lines.push(current);
			current = word;
		} else {
			current = candidate;
		}
	}
	if (current) lines.push(current);
	return lines.length ? lines : [""];
}

function getCurrentModelLabel(ctx: BannerContext): string {
	if (ctx.model) return `${ctx.model.provider}/${ctx.model.id}`;
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0; i -= 1) {
		const entry = branch[i];
		if (entry?.type === "model_change") return `${entry.provider}/${entry.modelId}`;
	}
	return "not set";
}

function getRecentActivitySummary(ctx: BannerContext): string {
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0; i -= 1) {
		const entry = branch[i]!;
		if (entry.type !== "message") continue;
		const msg = entry.message as { role?: string; content?: string | Array<{ type?: string; text?: string; name?: string }> } | undefined;
		const content = msg?.content;
		let raw = "";
		if (typeof content === "string") raw = content;
		else if (Array.isArray(content)) {
			raw = content.map((part) => {
				if (part?.type === "text" && typeof part.text === "string") return part.text;
				if (part?.type === "toolCall") return `[${typeof part.name === "string" ? part.name : "tool"}]`;
				return "";
			}).filter(Boolean).join(" ");
		}
		const text = raw.replace(/\s+/g, " ").trim();
		if (text) return `${msg?.role === "assistant" ? "agent" : msg?.role === "user" ? "you" : msg?.role}: ${text}`;
	}
	return "";
}

async function buildAgentCatalogSummary(agentDir: string): Promise<{ agents: string[]; chains: string[] }> {
	const agents: string[] = [];
	const chains: string[] = [];
	try {
		for (const entry of await readdir(agentDir, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
			const catalog = entry.name.endsWith(".chain.md") ? chains : agents;
			catalog.push(entry.name.replace(/(?:\.chain)?\.md$/i, ""));
		}
	} catch {
		return { agents: [], chains: [] };
	}
	return { agents: agents.sort(), chains: chains.sort() };
}

function detectSystemResources(): SystemResources {
	if (cachedResources) return cachedResources;
	cachedResources = {
		cpu: "",
		cores: cpus().length,
		ramTotal: `${Math.round(totalmem() / 1024 ** 3)}GB`,
		ramFree: "",
		gpu: null,
		docker: false,
	};
	try {
		if (process.platform === "darwin") {
			cachedResources.cpu = execSync("sysctl -n machdep.cpu.brand_string 2>/dev/null", { encoding: "utf8", timeout: 1000 }).trim();
		}
	} catch {}
	try {
		execSync(process.platform === "win32" ? "where docker" : "command -v docker", { timeout: 500, stdio: "ignore" });
		cachedResources.docker = true;
	} catch {}
	return cachedResources;
}

export async function buildFeynmanBanner(
	ctx: BannerContext,
	cache: BannerCache,
	workflows: readonly ResearchWorkflow[],
	toolCount: number,
	commandCount: number,
	widths: BannerWidth,
	agentDir = resolvePath(APP_ROOT, ".feynman", "agents"),
): Promise<(theme: BannerTheme, width: number, maxRows?: number) => string[]> {
	cache.agentSummaryPromise ??= buildAgentCatalogSummary(agentDir);
	const agentData = await cache.agentSummaryPromise;
	const resources = detectSystemResources();
	const agentCount = agentData.agents.length + agentData.chains.length;
	const activitySnapshot = getRecentActivitySummary(ctx);
	const sysSummary = [`${resources.cores} cores`, resources.ramTotal, ...(resources.docker ? ["docker"] : [])].join(" · ");
	const { visibleWidth, truncateToWidth } = widths;
	const truncateVisible = (t: string, max: number) => (visibleWidth(t) <= max ? t : truncateToWidth(t, max, max <= 3 ? "" : "..."));
	const padRight = (text: string, width: number) => {
		const clipped = truncateVisible(text, width);
		return `${clipped}${" ".repeat(Math.max(0, width - visibleWidth(clipped)))}`;
	};
	const workflowNames = workflows.map(({ name }) => name).join(" · ");

	return (theme, width, maxRows) => {
		const modelLabel = getCurrentModelLabel(ctx);
		const compact = () => [
			theme.fg("accent", theme.bold(truncateVisible(`Feynman v${FEYNMAN_VERSION} · ${modelLabel}`, width))),
			...(workflowNames ? [theme.fg("dim", truncateVisible(workflowNames, width))] : []),
		];
		if (maxRows !== undefined && (width < 40 || maxRows < 30)) return compact();
		const cardW = Math.min(Math.max(width - 2, 1), 120);
		const innerW = Math.max(cardW - 2, 0);
		const contentW = Math.max(innerW - 2, 0);
		const outerPad = " ".repeat(Math.max(0, Math.floor((width - cardW) / 2)));
		const lines: string[] = [];
		const push = (...items: string[]) => {
			for (const line of items) lines.push(`${outerPad}${line}`);
		};
		const border = (ch: string) => theme.fg("borderMuted", ch);
		const row = (content: string) => `${border("│")} ${padRight(content, contentW)} ${border("│")}`;
		const sep = () => `${border("├")}${border("─".repeat(innerW))}${border("┤")}`;

		const sessionId = ctx.sessionManager.getSessionName()?.trim() || ctx.sessionManager.getSessionId();
		const dirLabel = formatHeaderPath(ctx.cwd);

		push("");
		if (cardW >= 70) {
			const logoOffset = " ".repeat(Math.max(0, Math.floor((cardW - Math.max(...FEYNMAN_AGENT_LOGO.map((l) => l.length))) / 2)));
			for (const l of FEYNMAN_AGENT_LOGO) push(theme.fg("accent", theme.bold(`${logoOffset}${truncateVisible(l, cardW)}`)));
			push("");
		}
		const versionTag = ` v${FEYNMAN_VERSION} `;
		const gap = Math.max(0, innerW - versionTag.length);
		const gapL = Math.floor(gap / 2);
		push(border(`╭${"─".repeat(gapL)}`) + theme.fg("dim", versionTag) + border(`${"─".repeat(gap - gapL)}╮`));

		if (contentW >= 70) {
			const leftW = Math.min(38, Math.floor(contentW * 0.35));
			const rightW = contentW - leftW - 3;
			const descW = Math.max(10, rightW - 18);
			const leftValueW = Math.max(1, leftW - 11);
			const leftLines: string[] = [""];
			const pushLabeled = (label: string, value: string, color: "text" | "dim") => {
				const wrapped = wrapWords(value, leftValueW, widths);
				leftLines.push(`${theme.fg("dim", label.padEnd(10))} ${theme.fg(color, wrapped[0]!)}`, ...wrapped.slice(1).map((l) => `${" ".repeat(11)}${theme.fg(color, l)}`));
			};
			pushLabeled("model", modelLabel, "text");
			pushLabeled("directory", dirLabel, "text");
			pushLabeled("session", sessionId, "dim");
			leftLines.push("");
			pushLabeled("system", sysSummary, "dim");
			leftLines.push("", theme.fg("dim", `${toolCount} tools · ${agentCount} agents`));
			for (const [heading, items] of [["Agents", agentData.agents], ["Chains", agentData.chains]] as const) {
				if (items.length) leftLines.push("", theme.fg("accent", theme.bold(heading)), ...wrapWords(items.join(", "), leftW, widths).map((l) => theme.fg("dim", l)));
			}
			if (activitySnapshot) {
				const trimmed = visibleWidth(activitySnapshot) > leftW * 2 ? truncateToWidth(activitySnapshot, leftW * 2, "…") : activitySnapshot;
				leftLines.push("", theme.fg("accent", theme.bold("Last Activity")), ...wrapWords(trimmed, leftW, widths).map((l) => theme.fg("dim", l)));
			}
			const rightLines: string[] = ["", theme.fg("accent", theme.bold("Research Workflows"))];
			for (const wf of workflows) {
				for (const [idx, line] of wrapWords(shortDescription(wf.description), descW, widths).entries()) {
					rightLines.push(`${idx === 0 ? theme.fg("accent", padRight(wf.name, 16)) : " ".repeat(16)} ${theme.fg("dim", line)}`);
				}
			}
			for (let i = 0; i < Math.max(leftLines.length, rightLines.length); i++) {
				push(row(`${padRight(leftLines[i] ?? "", leftW)}${border(" │ ")}${padRight(rightLines[i] ?? "", rightW)}`));
			}
		} else {
			const valW = Math.max(1, contentW - 11);
			const empty = `${border("│")}${" ".repeat(innerW)}${border("│")}`;
			push(
				empty,
				row(`${theme.fg("dim", "model".padEnd(10))} ${theme.fg("text", truncateVisible(modelLabel, valW))}`),
				row(`${theme.fg("dim", "directory".padEnd(10))} ${theme.fg("text", truncateVisible(dirLabel, valW))}`),
				row(`${theme.fg("dim", "session".padEnd(10))} ${theme.fg("dim", truncateVisible(sessionId, valW))}`),
				row(theme.fg("dim", truncateVisible(sysSummary, contentW))),
				row(theme.fg("dim", truncateVisible(`${toolCount} tools · ${agentCount} agents · ${commandCount} commands`, contentW))),
				empty, sep(), row(theme.fg("accent", theme.bold("Research Workflows"))),
			);
			const descW = Math.max(1, contentW - 17);
			for (const wf of workflows) push(row(`${theme.fg("accent", padRight(wf.name, 16))} ${theme.fg("dim", truncateVisible(shortDescription(wf.description), descW))}`));
			if (agentData.agents.length > 0 || agentData.chains.length > 0) {
				push(sep(), row(theme.fg("accent", theme.bold("Agents & Chains"))));
				if (agentData.agents.length > 0) push(row(theme.fg("dim", truncateVisible(`agents  ${agentData.agents.join(", ")}`, contentW))));
				if (agentData.chains.length > 0) push(row(theme.fg("dim", truncateVisible(`chains  ${agentData.chains.join(", ")}`, contentW))));
			}
		}
		push(border(`╰${"─".repeat(innerW)}╯`), "");
		return maxRows !== undefined && lines.length > maxRows - 12 ? compact() : lines;
	};
}
