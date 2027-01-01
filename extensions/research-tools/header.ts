import { execSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { cpus, homedir, totalmem } from "node:os";
import { resolve as resolvePath } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { getWorkflowDescription, readPromptSpecs } from "../../metadata/commands.mjs";
import { onLanguageChange, resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";
import { APP_ROOT, FEYNMAN_AGENT_LOGO, FEYNMAN_VERSION } from "./shared.js";

type SystemResources = { cpu: string; cores: number; ramTotal: string; ramFree: string; gpu: string | null; docker: boolean };
const DESC_PREFIXES = ["run a ", "run an ", "set up a ", "build a ", "build the ", "turn ", "design the ", "produce a ", "compare ", "simulate ", "inspect ", "write a ", "plan or execute a ", "prepare a "];
let cachedResources: SystemResources | null = null;

const formatHeaderPath = (p: string) => { const h = homedir(); return p.startsWith(h) ? `~${p.slice(h.length)}` : p; };
const truncateVisible = (text: string, max: number) => (visibleWidth(text) <= max ? text : truncateToWidth(text, max, max <= 3 ? "" : "..."));
const padRight = (text: string, w: number) => { const c = truncateVisible(text, w); return `${c}${" ".repeat(Math.max(0, w - visibleWidth(c)))}`; };
const shortDescription = (desc: string, lang: FeynmanLanguage) => {
	if (lang !== "en") return desc;
	const prefix = DESC_PREFIXES.find((p) => desc.toLowerCase().startsWith(p));
	return prefix ? desc.slice(prefix.length) : desc;
};

function wrapWords(text: string, maxW: number): string[] {
	const lines: string[] = [];
	let cur = "";
	for (let word of text.split(" ")) {
		if (visibleWidth(word) > maxW) { if (cur) { lines.push(cur); cur = ""; } word = truncateToWidth(word, maxW, maxW > 3 ? "…" : ""); }
		const test = cur ? `${cur} ${word}` : word;
		if (cur && visibleWidth(test) > maxW) { lines.push(cur); cur = word; } else cur = test;
	}
	if (cur) lines.push(cur);
	return lines.length ? lines : [""];
}

function getCurrentModelLabel(ctx: ExtensionContext, lang: FeynmanLanguage): string {
	if (ctx.model) return `${ctx.model.provider}/${ctx.model.id}`;
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0; i -= 1) if (branch[i]!.type === "model_change") return `${(branch[i] as any).provider}/${(branch[i] as any).modelId}`;
	return t("not set", "não definido", lang);
}

function getRecentActivitySummary(ctx: ExtensionContext, lang: FeynmanLanguage): string {
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0; i -= 1) {
		const entry = branch[i]!;
		if (entry.type !== "message") continue;
		const msg = (entry as any).message;
		const content = msg?.content;
		const toolWord = t("tool", "ferramenta", lang);
		const raw = typeof content === "string" ? content : Array.isArray(content)
			? content.map((it: any) => (it?.type === "text" && typeof it.text === "string" ? it.text : it?.type === "toolCall" ? `[${typeof it.name === "string" ? it.name : toolWord}]` : "")).filter(Boolean).join(" ")
			: "";
		const text = raw.replace(/\s+/g, " ").trim();
		if (text) {
			const role = msg.role === "assistant"
				? t("agent", "agente", lang)
				: msg.role === "user"
					? t("you", "você", lang)
					: msg.role === "toolResult"
						? t("result", "resultado", lang)
						: msg.role;
			return `${role}: ${text}`;
		}
	}
	return "";
}

async function buildAgentCatalogSummary(): Promise<{ agents: string[]; chains: string[] }> {
	const agents: string[] = [], chains: string[] = [];
	try {
		for (const e of await readdir(resolvePath(APP_ROOT, ".feynman", "agents"), { withFileTypes: true })) {
			if (!e.isFile() || !e.name.endsWith(".md")) continue;
			(e.name.endsWith(".chain.md") ? chains : agents).push(e.name.replace(/(?:\.chain)?\.md$/i, ""));
		}
	} catch { return { agents: [], chains: [] }; }
	return { agents: agents.sort(), chains: chains.sort() };
}

function detectSystemResources(): SystemResources {
	if (cachedResources) return cachedResources;
	cachedResources = { cpu: "", cores: cpus().length, ramTotal: `${Math.round(totalmem() / 1024 ** 3)}GB`, ramFree: "", gpu: null, docker: false };
	try { if (process.platform === "darwin") cachedResources.cpu = execSync("sysctl -n machdep.cpu.brand_string 2>/dev/null", { encoding: "utf8", timeout: 1000 }).trim(); } catch {}
	try { execSync(process.platform === "win32" ? "where docker" : "command -v docker", { timeout: 500, stdio: "ignore" }); cachedResources.docker = true; } catch {}
	return cachedResources;
}

export function getResearchWorkflows(pi: Pick<ExtensionAPI, "getCommands">, appRoot = APP_ROOT) {
	const names = new Set(readPromptSpecs(appRoot).map((s) => s.name));
	return pi.getCommands().filter((c) => c.source === "prompt" && names.has(c.name)).map((c) => ({ rawName: c.name, name: `/${c.name}`, description: c.description ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
}

export function installFeynmanHeader(pi: ExtensionAPI, ctx: ExtensionContext, cache: { agentSummaryPromise?: Promise<{ agents: string[]; chains: string[] }>; unsubscribeLanguage?: () => void }): void | Promise<void> {
	if (!ctx.hasUI) return;
	cache.agentSummaryPromise ??= buildAgentCatalogSummary();
	return cache.agentSummaryPromise.then((agentData) => {
		const resources = detectSystemResources();
		const workflows = getResearchWorkflows(pi).filter((wf) => wf.name !== "/log");
		const toolCount = pi.getAllTools().length, commandCount = pi.getCommands().length, agentCount = agentData.agents.length + agentData.chains.length;

		cache.unsubscribeLanguage?.();
		let requestRender: (() => void) | undefined;
		cache.unsubscribeLanguage = onLanguageChange(() => {
			requestRender?.();
		});

		ctx.ui.setHeader((tui, theme) => {
			requestRender = () => tui?.requestRender?.();
			return {
				render(width: number): string[] {
					const lang = resolveActiveLanguage();
					const sysSummary = [`${resources.cores} ${t("cores", "núcleos", lang)}`, resources.ramTotal, ...(resources.docker ? ["docker"] : [])].join(" · ");
					const activitySnapshot = getRecentActivitySummary(ctx, lang);
					const cardW = Math.min(Math.max(width - 2, 1), 120), innerW = Math.max(cardW - 2, 0), contentW = Math.max(innerW - 2, 0);
					const outerPad = " ".repeat(Math.max(0, Math.floor((width - cardW) / 2)));
					const lines: string[] = [];
					const push = (...items: string[]) => { for (const line of items) lines.push(`${outerPad}${line}`); };
					const border = (ch: string) => theme.fg("borderMuted", ch);
					const row = (content: string) => `${border("│")} ${padRight(content, contentW)} ${border("│")}`;
					const sep = () => `${border("├")}${border("─".repeat(innerW))}${border("┤")}`;
					const modelLabel = getCurrentModelLabel(ctx, lang);
					const sessionId = ctx.sessionManager.getSessionName()?.trim() || ctx.sessionManager.getSessionId();
					const dirLabel = formatHeaderPath(ctx.cwd);
					const workflowHeading = t("Research Workflows", "Fluxos de pesquisa", lang);
					const agentsHeading = t("Agents", "Agentes", lang);
					const chainsHeading = t("Chains", "Sequências", lang);
					const agentsAndChainsHeading = t("Agents & Chains", "Agentes e sequências", lang);
					const modelKey = t("model", "modelo", lang);
					const dirKey = t("directory", "pasta", lang);
					const sessionKey = t("session", "sessão", lang);
					const sysKey = t("system", "sistema", lang);
					const langKey = t("language", "idioma", lang);

					push("");
					if (cardW >= 70) {
						const logoOffset = " ".repeat(Math.max(0, Math.floor((cardW - Math.max(...FEYNMAN_AGENT_LOGO.map((l) => l.length))) / 2)));
						for (const l of FEYNMAN_AGENT_LOGO) push(theme.fg("accent", theme.bold(`${logoOffset}${truncateVisible(l, cardW)}`)));
						push("");
					}
					const versionTag = ` v${FEYNMAN_VERSION} `, gap = Math.max(0, innerW - versionTag.length), gapL = Math.floor(gap / 2);
					push(border(`╭${"─".repeat(gapL)}`) + theme.fg("dim", versionTag) + border(`${"─".repeat(gap - gapL)}╮`));

					if (contentW >= 70) {
						const leftW = Math.min(38, Math.floor(contentW * 0.35)), rightW = contentW - leftW - 3, descW = Math.max(10, rightW - 18), leftValueW = Math.max(1, leftW - 11);
						const leftLines: string[] = [""];
						const pushLabeled = (label: string, value: string, color: "text" | "dim") => {
							const wrapped = wrapWords(value, leftValueW);
							leftLines.push(`${theme.fg("dim", label.padEnd(10))} ${theme.fg(color, wrapped[0]!)}`, ...wrapped.slice(1).map((l) => `${" ".repeat(11)}${theme.fg(color, l)}`));
						};
						pushLabeled(modelKey, modelLabel, "text");
						pushLabeled(dirKey, dirLabel, "text");
						pushLabeled(sessionKey, sessionId, "dim");
						pushLabeled(langKey, lang, "dim");
						leftLines.push("");
						pushLabeled(sysKey, sysSummary, "dim");
						leftLines.push("", ...wrapWords(t(`${toolCount} tools · ${agentCount} agents`, `${toolCount} ferramentas · ${agentCount} agentes`, lang), leftW).map((l) => theme.fg("dim", l)));
						for (const [heading, items] of [[agentsHeading, agentData.agents], [chainsHeading, agentData.chains]] as const) {
							if (items.length) leftLines.push("", theme.fg("accent", theme.bold(heading)), ...wrapWords(items.join(", "), leftW).map((l) => theme.fg("dim", l)));
						}
						if (activitySnapshot) {
							const trimmed = visibleWidth(activitySnapshot) > leftW * 2 ? truncateToWidth(activitySnapshot, leftW * 2, "…") : activitySnapshot;
							leftLines.push("", theme.fg("accent", theme.bold(t("Last Activity", "Última atividade", lang))), ...wrapWords(trimmed, leftW).map((l) => theme.fg("dim", l)));
						}
						const rightLines: string[] = ["", theme.fg("accent", theme.bold(workflowHeading))];
						for (const wf of workflows) {
							const localizedDesc = getWorkflowDescription(wf.rawName, wf.description, lang);
							for (const [idx, line] of wrapWords(shortDescription(localizedDesc, lang), descW).entries()) {
								rightLines.push(`${idx === 0 ? theme.fg("accent", padRight(wf.name, 16)) : " ".repeat(16)} ${theme.fg("dim", line)}`);
							}
						}
						for (let i = 0; i < Math.max(leftLines.length, rightLines.length); i++) {
							push(row(`${padRight(leftLines[i] ?? "", leftW)}${border(" │ ")}${padRight(rightLines[i] ?? "", rightW)}`));
						}
					} else {
						const valW = Math.max(1, contentW - 11), empty = `${border("│")}${" ".repeat(innerW)}${border("│")}`;
						push(
							empty,
							row(`${theme.fg("dim", modelKey.padEnd(10))} ${theme.fg("text", truncateVisible(modelLabel, valW))}`),
							row(`${theme.fg("dim", dirKey.padEnd(10))} ${theme.fg("text", truncateVisible(dirLabel, valW))}`),
							row(`${theme.fg("dim", sessionKey.padEnd(10))} ${theme.fg("dim", truncateVisible(sessionId, valW))}`),
							row(`${theme.fg("dim", langKey.padEnd(10))} ${theme.fg("dim", truncateVisible(lang, valW))}`),
							row(theme.fg("dim", truncateVisible(sysSummary, contentW))),
							row(theme.fg("dim", truncateVisible(t(`${toolCount} tools · ${agentCount} agents · ${commandCount} commands`, `${toolCount} ferramentas · ${agentCount} agentes · ${commandCount} comandos`, lang), contentW))),
							empty, sep(), row(theme.fg("accent", theme.bold(workflowHeading))),
						);
						const descW = Math.max(1, contentW - 17);
						for (const wf of workflows) {
							const localizedDesc = getWorkflowDescription(wf.rawName, wf.description, lang);
							push(row(`${theme.fg("accent", padRight(wf.name, 16))} ${theme.fg("dim", truncateVisible(shortDescription(localizedDesc, lang), descW))}`));
						}
						if (agentData.agents.length > 0 || agentData.chains.length > 0) {
							push(sep(), row(theme.fg("accent", theme.bold(agentsAndChainsHeading))));
							if (agentData.agents.length > 0) push(row(theme.fg("dim", truncateVisible(`${agentsHeading.toLowerCase()}  ${agentData.agents.join(", ")}`, contentW))));
							if (agentData.chains.length > 0) push(row(theme.fg("dim", truncateVisible(`${chainsHeading.toLowerCase()}  ${agentData.chains.join(", ")}`, contentW))));
						}
					}
					push(border(`╰${"─".repeat(innerW)}╯`), "");
					return lines;
				},
				invalidate() {},
			};
		});
	});
}
