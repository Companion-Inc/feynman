import { FEYNMAN_ASCII_LOGO } from "../../logo.mjs";

export const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const rgb = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;
const INK = rgb(211, 198, 170);
const STONE = rgb(157, 169, 160);
export const ASH = rgb(133, 146, 137);
const DARK_ASH = rgb(92, 106, 114);
export const SAGE = rgb(167, 192, 128);
const TEAL = rgb(127, 187, 179);
const ROSE = rgb(230, 126, 128);

const paint = (text: string, ...codes: string[]) => `${codes.join("")}${text}${RESET}`;

export const printInfo = (text: string) => console.log(paint(`  ${text}`, ASH));
export const printSuccess = (text: string) => console.log(paint(`✓ ${text}`, SAGE, BOLD));
export const printWarning = (text: string) => console.log(paint(`⚠ ${text}`, STONE, BOLD));
export const printError = (text: string) => console.log(paint(`✗ ${text}`, ROSE, BOLD));
export const printSection = (title: string) => console.log(`\n${paint(`◆ ${title}`, TEAL, BOLD)}`);

export function printAsciiHeader(subtitleLines: string[] = []): void {
	console.log("");
	for (const line of FEYNMAN_ASCII_LOGO) console.log(paint(`  ${line}`, TEAL, BOLD));
	for (const line of subtitleLines) console.log(paint(`  ${line}`, ASH));
	console.log("");
}

export function printPanel(title: string, subtitleLines: string[] = []): void {
	const inner = 53;
	const border = "─".repeat(inner + 2);
	const renderLine = (text: string, color: string, bold = false) => {
		const content = text.length > inner ? `${text.slice(0, inner - 3)}...` : text;
		return `${DARK_ASH}${BOLD}│${RESET} ${bold ? `${color}${BOLD}` : color}${content.padEnd(inner)}${RESET} ${DARK_ASH}${BOLD}│${RESET}`;
	};
	console.log(`\n${paint(`┌${border}┐`, DARK_ASH, BOLD)}`);
	console.log(renderLine(title, TEAL, true));
	if (subtitleLines.length > 0) {
		console.log(paint(`├${border}┤`, DARK_ASH, BOLD));
		for (const line of subtitleLines) console.log(renderLine(line, INK));
	}
	console.log(`${paint(`└${border}┘`, DARK_ASH, BOLD)}\n`);
}
