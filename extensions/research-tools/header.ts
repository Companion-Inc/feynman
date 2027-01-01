import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve as resolvePath } from "node:path";

import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getTerminalColorMode, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { FEYNMAN_ASCII_LOGO, renderFeynmanGradientLogo } from "../../logo.mjs";
import { getWorkflowDescription, readPromptSpecs } from "../../metadata/commands.mjs";
import { onLanguageChange, resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";
import { APP_ROOT, FEYNMAN_VERSION } from "./shared.js";

const formatHeaderPath = (p: string) => {
	const h = homedir();
	return p === h ? "~" : p.startsWith(`${h}/`) || p.startsWith(`${h}\\`) ? `~${p.slice(h.length)}` : p;
};
const truncateVisible = (text: string, max: number) =>
	max <= 0 ? "" : visibleWidth(text) <= max ? text : truncateToWidth(text, max, max <= 3 ? "" : "…");
const padRight = (text: string, w: number) => {
	const c = truncateVisible(text, w);
	return `${c}${" ".repeat(Math.max(0, w - visibleWidth(c)))}`;
};

const COMPACT_WORKFLOW_SUMMARIES: Record<string, [string, string]> = {
	audit: ["Compare paper claims vs public code", "Afirmações do artigo vs código público"],
	autoresearch: ["Bounded experiment loop against benchmarks", "Ciclo limitado de experimentos"],
	compare: ["Source comparison matrix & confidence", "Matriz de comparação de fontes"],
	deepresearch: ["Planned investigation with inline citations", "Investigação planejada com citações"],
	draft: ["Paper-style draft from research findings", "Rascunho em formato de artigo"],
	lit: ["Literature review, consensus & open gaps", "Revisão de literatura e lacunas"],
	recipe: ["Ranked ML training recipes & code", "Receitas ranqueadas de treino de ML"],
	replicate: ["Step-by-step paper replication plan", "Plano de reprodução de artigo"],
	review: ["Critique with severity & revision plan", "Crítica com gravidade e plano de revisão"],
	summarize: ["Summarize paper, repo, or PDF", "Resumo de artigo, repositório ou PDF"],
};

function shortDescription(rawName: string, desc: string, lang: FeynmanLanguage): string {
	const summary = COMPACT_WORKFLOW_SUMMARIES[rawName];
	if (summary) return t(summary[0], summary[1], lang);
	return desc.replace(/\.$/, "");
}

function wrapWords(text: string, maxW: number): string[] {
	if (maxW <= 0) return [""];
	const lines: string[] = [];
	let cur = "";
	for (let word of text.split(/\s+/).filter(Boolean)) {
		if (visibleWidth(word) > maxW) {
			if (cur) { lines.push(cur); cur = ""; }
			word = truncateVisible(word, maxW);
		}
		const candidate = cur ? `${cur} ${word}` : word;
		if (cur && visibleWidth(candidate) > maxW) {
			lines.push(cur);
			cur = word;
		} else {
			cur = candidate;
		}
	}
	if (cur) lines.push(cur);
	return lines.length > 0 ? lines : [""];
}

function getCurrentModelLabel(ctx: ExtensionContext, lang: FeynmanLanguage): string {
	if (ctx.model) return `${ctx.model.provider}/${ctx.model.id}`;
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0; i -= 1) {
		if (branch[i]!.type === "model_change") {
			return `${(branch[i] as any).provider}/${(branch[i] as any).modelId}`;
		}
	}
	return t("not set", "não definido", lang);
}

function formatSessionLabel(ctx: ExtensionContext): string {
	const named = ctx.sessionManager.getSessionName()?.trim();
	if (named) return named;
	const id = ctx.sessionManager.getSessionId() ?? "";
	return id.length > 12 ? id.slice(0, 8) : id || "—";
}

function readActiveServiceTier(): string | undefined {
	const fromEnv = process.env.FEYNMAN_SERVICE_TIER?.trim().toLowerCase();
	if (fromEnv) return fromEnv;
	try {
		const raw = readFileSync(resolvePath(getAgentDir(), "settings.json"), "utf8").replace(/^\uFEFF/, "");
		const parsed = JSON.parse(raw) as { serviceTier?: unknown };
		return typeof parsed?.serviceTier === "string" && parsed.serviceTier.trim() ? parsed.serviceTier.trim() : undefined;
	} catch {
		return undefined;
	}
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

export function getResearchWorkflows(pi: Pick<ExtensionAPI, "getCommands">, appRoot = APP_ROOT) {
	const names = new Set(readPromptSpecs(appRoot).map((s) => s.name));
	return pi.getCommands()
		.filter((c) => c.source === "prompt" && names.has(c.name))
		.map((c) => ({ rawName: c.name, name: `/${c.name}`, description: c.description ?? "" }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

function getLogoLines(): string[] {
	if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") {
		return [...FEYNMAN_ASCII_LOGO];
	}
	if (!process.stdout.isTTY && !(process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0")) {
		return [...FEYNMAN_ASCII_LOGO];
	}
	try {
		return renderFeynmanGradientLogo({ colorMode: getTerminalColorMode() });
	} catch {
		return renderFeynmanGradientLogo({ colorMode: "truecolor" });
	}
}

export function installFeynmanHeader(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	cache: { agentSummaryPromise?: Promise<{ agents: string[]; chains: string[] }>; unsubscribeLanguage?: () => void },
): void | Promise<void> {
	if (!ctx.hasUI) return;
	cache.agentSummaryPromise ??= buildAgentCatalogSummary();
	return cache.agentSummaryPromise.then((agentData) => {
		const workflows = getResearchWorkflows(pi).filter((wf) => wf.name !== "/log");
		const toolCount = pi.getAllTools().length;
		const agentCount = agentData.agents.length + agentData.chains.length;

		cache.unsubscribeLanguage?.();
		let requestRender: (() => void) | undefined;
		cache.unsubscribeLanguage = onLanguageChange(() => {
			requestRender?.();
		});

		ctx.ui.setHeader((tui, theme) => {
			requestRender = () => tui?.requestRender?.();
			return {
				render(width: number): string[] {
					if (width <= 0) return [];
					if (width < 20) {
						return [truncateVisible(`◈ feynman v${FEYNMAN_VERSION}`, width)];
					}
					const lang = resolveActiveLanguage();
					const cardW = Math.min(width, 124);
					const innerW = Math.max(cardW - 2, 0);
					const padX = cardW >= 72 ? 2 : 1;
					const contentW = Math.max(innerW - padX * 2, 0);
					const sidePad = " ".repeat(padX);
					const b = (ch: string) => theme.fg("borderMuted", ch);
					const row = (content: string) => `${b("│")}${sidePad}${padRight(content, contentW)}${sidePad}${b("│")}`;
					const emptyRow = () => `${b("│")}${" ".repeat(innerW)}${b("│")}`;
					const outerOffset = " ".repeat(Math.max(0, Math.floor((width - cardW) / 2)));
					const pushOut = (lines: string[], line: string) => lines.push(`${outerOffset}${line}`);

					const modelLabel = getCurrentModelLabel(ctx, lang);
					const dirLabel = formatHeaderPath(ctx.cwd);
					const sessionLabel = formatSessionLabel(ctx);
					const serviceTier = readActiveServiceTier();
					const activitySnapshot = getRecentActivitySummary(ctx, lang);
					const workflowHeading = t("Research Workflows", "Fluxos de pesquisa", lang);
					const modelKey = t("model", "modelo", lang);
					const dirKey = t("folder", "pasta", lang);
					const sessionKey = t("session", "sessão", lang);
					const agentsKey = t("agents", "agentes", lang);
					const lastKey = t("last", "última", lang);
					const hints = t(
						"/help commands  ·  /outputs artifacts  ·  /language en/pt-BR  ·  Shift+Enter newline  ·  Shift+Tab thinking",
						"/help comandos  ·  /outputs arquivos  ·  /language en/pt-BR  ·  Shift+Enter nova linha  ·  Shift+Tab raciocínio",
						lang,
					);

					const lines: string[] = [];
					const logoLines = getLogoLines();
					const logoWidth = Math.max(...FEYNMAN_ASCII_LOGO.map((l) => visibleWidth(l)));
					if (cardW >= logoWidth + 2) {
						const logoPad = " ".repeat(Math.max(0, Math.floor((width - logoWidth) / 2)));
						lines.push("");
						for (const logoLine of logoLines) {
							lines.push(`${logoPad}${logoLine}`);
						}
						lines.push("");
					}

					const brandLeft = ` ◈ v${FEYNMAN_VERSION} `;
					const langBadge = ` ${lang === "pt-BR" ? "PT-BR" : "EN"}${serviceTier ? ` · ${serviceTier}` : ""} `;
					const topLeftLen = visibleWidth(brandLeft);
					const topRightLen = visibleWidth(langBadge);
					const topFill = Math.max(0, innerW - 1 - topLeftLen - topRightLen);
					const topBorder = topLeftLen + topRightLen + 1 <= innerW
						? b("╭─") +
							theme.fg("accent", theme.bold(brandLeft)) +
							b("─".repeat(topFill)) +
							theme.fg("borderAccent", langBadge) +
							b("╮")
						: b("╭") + padRight(theme.fg("accent", theme.bold(` feynman v${FEYNMAN_VERSION} `)), innerW) + b("╮");

					pushOut(lines, topBorder);

					if (contentW >= 80) {
						const leftW = Math.min(46, Math.max(32, Math.floor(contentW * 0.39)));
						const rightW = contentW - leftW - 3;
						const keyW = 9;
						const valW = Math.max(10, leftW - keyW - 1);
						const leftLines: string[] = [];
						const pushKv = (key: string, value: string, color: "text" | "dim" | "borderAccent") => {
							leftLines.push(`${theme.fg("dim", padRight(key, keyW))} ${theme.fg(color, truncateVisible(value, valW))}`);
						};
						pushKv(modelKey, modelLabel, "text");
						pushKv(dirKey, dirLabel, "text");
						pushKv(sessionKey, sessionLabel, "dim");
						if (agentData.agents.length > 0) {
							const wrappedAgents = wrapWords(agentData.agents.join(", "), valW);
							leftLines.push(`${theme.fg("dim", padRight(agentsKey, keyW))} ${theme.fg("dim", wrappedAgents[0]!)}`);
							for (const cont of wrappedAgents.slice(1)) {
								leftLines.push(`${" ".repeat(keyW + 1)}${theme.fg("dim", cont)}`);
							}
						}
						if (agentData.chains.length > 0) {
							const wrappedChains = wrapWords(agentData.chains.join(", "), valW);
							leftLines.push(`${theme.fg("dim", padRight(t("chains", "seq.", lang), keyW))} ${theme.fg("dim", wrappedChains[0]!)}`);
							for (const cont of wrappedChains.slice(1)) {
								leftLines.push(`${" ".repeat(keyW + 1)}${theme.fg("dim", cont)}`);
							}
						}
						if (activitySnapshot) {
							pushKv(lastKey, activitySnapshot, "dim");
						}
						leftLines.push(
							"",
							theme.fg("dim", truncateVisible(t(
								`${toolCount} tools · ${agentCount} agents · ${workflows.length} workflows`,
								`${toolCount} ferramentas · ${agentCount} agentes · ${workflows.length} fluxos`,
								lang,
							), leftW)),
						);

						const wfColW = Math.min(
							22,
							Math.max(12, ...workflows.map((wf) => Math.min(visibleWidth(wf.name), 20))) + 2,
						);
						const descW = Math.max(8, rightW - wfColW);
						const rightLines: string[] = [theme.fg("borderAccent", theme.bold(workflowHeading))];
						for (const wf of workflows) {
							const nameCol = padRight(truncateVisible(wf.name, wfColW - 2), wfColW);
							const localizedDesc = shortDescription(wf.rawName, getWorkflowDescription(wf.rawName, wf.description, lang), lang);
							rightLines.push(`${theme.fg("accent", nameCol)}${theme.fg("dim", truncateVisible(localizedDesc, descW))}`);
						}

						const divCol = `${b("│")} `;
						pushOut(lines, row(`${padRight("", leftW)} ${b("│")} ${padRight("", rightW)}`));
						const rowCount = Math.max(leftLines.length, rightLines.length);
						for (let i = 0; i < rowCount; i += 1) {
							pushOut(lines, row(`${padRight(leftLines[i] ?? "", leftW)} ${divCol}${padRight(rightLines[i] ?? "", rightW)}`));
						}
						pushOut(lines, row(`${padRight("", leftW)} ${b("│")} ${padRight("", rightW)}`));
						const leftSpan = padX + leftW + 1;
						pushOut(lines, b("├") + b("─".repeat(leftSpan)) + b("┴") + b("─".repeat(Math.max(0, innerW - leftSpan - 1))) + b("┤"));
						pushOut(lines, row(theme.fg("dim", truncateVisible(hints, contentW))));
					} else {
						const keyW = 8;
						const valW = Math.max(1, contentW - keyW - 1);
						pushOut(lines, emptyRow());
						pushOut(lines, row(`${theme.fg("dim", padRight(modelKey, keyW))} ${theme.fg("text", truncateVisible(modelLabel, valW))}`));
						pushOut(lines, row(`${theme.fg("dim", padRight(dirKey, keyW))} ${theme.fg("text", truncateVisible(dirLabel, valW))}`));
						pushOut(lines, row(`${theme.fg("dim", padRight(sessionKey, keyW))} ${theme.fg("dim", truncateVisible(`${sessionLabel} · ${toolCount}t · ${agentCount}a`, valW))}`));
						if (workflows.length > 0) {
							pushOut(lines, b("├") + b("─".repeat(innerW)) + b("┤"));
							pushOut(lines, row(theme.fg("borderAccent", theme.bold(workflowHeading))));
							const wfColW = Math.min(
								Math.min(20, Math.max(12, Math.floor(contentW * 0.4))),
								Math.max(12, ...workflows.map((wf) => Math.min(visibleWidth(wf.name), 18))) + 2,
							);
							const descW = Math.max(0, contentW - wfColW);
							for (const wf of workflows) {
								const localizedDesc = shortDescription(wf.rawName, getWorkflowDescription(wf.rawName, wf.description, lang), lang);
								const nameCol = padRight(truncateVisible(wf.name, Math.max(1, wfColW - 2)), wfColW);
								pushOut(lines, row(`${theme.fg("accent", nameCol)}${descW >= 6 ? theme.fg("dim", truncateVisible(localizedDesc, descW)) : ""}`));
							}
						}
						pushOut(lines, b("├") + b("─".repeat(innerW)) + b("┤"));
						pushOut(lines, row(theme.fg("dim", truncateVisible("/help · /outputs · /language", contentW))));
					}

					pushOut(lines, b(`╰${"─".repeat(innerW)}╯`));
					return lines.map((line) => (visibleWidth(line) <= width ? line : truncateToWidth(line, width)));
				},
				invalidate() {},
			};
		});
	});
}
