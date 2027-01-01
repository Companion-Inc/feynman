import { visibleWidth } from "@earendil-works/pi-tui";

import { FEYNMAN_ASCII_LOGO, renderFeynmanGradientLogo } from "../../logo.mjs";

export const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const rgb = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;
export const INK = rgb(211, 198, 170);
export const STONE = rgb(165, 178, 168);
export const ASH = rgb(147, 161, 152);
export const DARK_ASH = rgb(104, 119, 127);
export const SAGE = rgb(167, 192, 128);
export const TEAL = rgb(127, 187, 179);
export const AMBER = rgb(219, 188, 127);
export const ROSE = rgb(230, 126, 128);

export function colorsEnabled(): boolean {
	if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
	if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
	if (process.env.TERM === "dumb") return false;
	return Boolean(process.stdout.isTTY);
}

export function getTerminalWidth(): number {
	const cols = process.stdout.columns;
	if (typeof cols === "number" && Number.isFinite(cols) && cols > 0) {
		return Math.max(36, Math.min(cols, 108));
	}
	return 80;
}

export const paint = (text: string, ...codes: string[]): string =>
	colorsEnabled() && codes.length > 0 ? `${codes.join("")}${text}${RESET}` : text;

export function wrapText(text: string, maxWidth: number): string[] {
	const width = Math.max(12, maxWidth);
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		const words = paragraph.split(/\s+/).filter(Boolean);
		if (words.length === 0) {
			lines.push("");
			continue;
		}
		let current = "";
		for (const word of words) {
			const candidate = current ? `${current} ${word}` : word;
			if (current && visibleWidth(candidate) > width) {
				lines.push(current);
				current = word;
			} else {
				current = candidate;
			}
		}
		if (current) lines.push(current);
	}
	return lines.length > 0 ? lines : [""];
}

export const padVisible = (text: string, width: number): string =>
	`${text}${" ".repeat(Math.max(0, width - visibleWidth(text)))}`;

export const printInfo = (text: string) => console.log(paint(`  ${text}`, ASH));
export const printSuccess = (text: string) => console.log(paint(`✓ ${text}`, SAGE, BOLD));
export const printWarning = (text: string) => console.log(paint(`⚠ ${text}`, AMBER, BOLD));
export const printError = (text: string) => console.log(paint(`✗ ${text}`, ROSE, BOLD));
export const printSection = (title: string) => console.log(`\n${paint(`◆ ${title}`, TEAL, BOLD)}`);

export function printKeyValue(
	label: string,
	value: string,
	options: { labelWidth?: number; status?: "ok" | "warn" | "error" | "muted"; indent?: string; inline?: boolean } = {},
): void {
	const labelW = options.labelWidth ?? 22;
	const indent = options.indent ?? "  ";
	const icon = options.status === "ok"
		? `${paint("✓", SAGE, BOLD)} `
		: options.status === "warn"
			? `${paint("⚠", AMBER, BOLD)} `
			: options.status === "error"
				? `${paint("✗", ROSE, BOLD)} `
				: options.status === "muted"
					? `${paint("·", DARK_ASH)} `
					: "";
	const valueColor = options.status === "ok"
		? INK
		: options.status === "warn"
			? AMBER
			: options.status === "error"
				? ROSE
				: options.status === "muted"
					? ASH
					: INK;
	if (options.inline) {
		console.log(`${indent}${icon}${paint(`${label}:`, STONE)} ${paint(value, valueColor)}`);
		return;
	}
	const prefixLen = visibleWidth(indent) + (icon ? 2 : 0) + labelW + 2;
	const availW = Math.max(18, getTerminalWidth() - prefixLen);
	const wrapped = wrapText(value, availW);
	console.log(`${indent}${icon}${paint(padVisible(label, labelW), STONE)}  ${paint(wrapped[0]!, valueColor)}`);
	for (const line of wrapped.slice(1)) {
		console.log(`${" ".repeat(prefixLen)}${paint(line, valueColor)}`);
	}
}

export function printAlignedRow(usage: string, description: string, columnWidth = 34): void {
	const termW = getTerminalWidth();
	const indent = "  ";
	const gap = 2;
	const usageW = visibleWidth(usage);
	if (usageW > columnWidth || termW < columnWidth + 24) {
		console.log(`${indent}${paint(usage, SAGE)}`);
		for (const line of wrapText(description, Math.max(20, termW - 6))) {
			console.log(`${indent}    ${paint(line, ASH)}`);
		}
		return;
	}
	const descW = Math.max(18, termW - visibleWidth(indent) - columnWidth - gap);
	const wrapped = wrapText(description, descW);
	console.log(`${indent}${paint(padVisible(usage, columnWidth), SAGE)}${" ".repeat(gap)}${paint(wrapped[0]!, ASH)}`);
	const hang = " ".repeat(visibleWidth(indent) + columnWidth + gap);
	for (const line of wrapped.slice(1)) {
		console.log(`${hang}${paint(line, ASH)}`);
	}
}

export function printAsciiHeader(subtitleLines: string[] = [], badge?: string): void {
	const termW = getTerminalWidth();
	if (termW >= 72) {
		const logoLines = colorsEnabled()
			? renderFeynmanGradientLogo({ colorMode: "truecolor" })
			: FEYNMAN_ASCII_LOGO;
		console.log("");
		for (const line of logoLines) console.log(`  ${line}`);
		if (badge) console.log(`  ${paint(badge, TEAL, BOLD)}`);
		for (const line of subtitleLines) console.log(paint(`  ${line}`, ASH));
		console.log("");
		return;
	}
	printPanel("◈ feynman", subtitleLines, badge);
}

export function printPanel(title: string, subtitleLines: string[] = [], badge?: string): void {
	const inner = Math.min(Math.max(getTerminalWidth() - 4, 30), 76);
	const badgePart = badge ? ` ${badge} ` : "";
	const titlePart = ` ${title} `;
	const fill = Math.max(0, inner + 1 - visibleWidth(titlePart) - visibleWidth(badgePart));
	const top = badge
		? paint("╭─", DARK_ASH) + paint(titlePart, TEAL, BOLD) + paint("─".repeat(fill), DARK_ASH) + paint(badgePart, SAGE) + paint("╮", DARK_ASH)
		: paint(`╭─${"─".repeat(inner + 1)}╮`, DARK_ASH);
	const renderLine = (text: string, color: string, bold = false) => {
		const wrapped = wrapText(text, inner);
		return wrapped.map((line) =>
			`${paint("│", DARK_ASH)} ${bold ? paint(padVisible(line, inner), color, BOLD) : paint(padVisible(line, inner), color)} ${paint("│", DARK_ASH)}`,
		);
	};
	console.log(`\n${top}`);
	if (!badge) {
		for (const l of renderLine(title, TEAL, true)) console.log(l);
	}
	if (subtitleLines.length > 0) {
		if (!badge) console.log(paint(`├${"─".repeat(inner + 2)}┤`, DARK_ASH));
		for (const line of subtitleLines) {
			for (const l of renderLine(line, INK)) console.log(l);
		}
	}
	console.log(paint(`╰${"─".repeat(inner + 2)}╯`, DARK_ASH));
}
