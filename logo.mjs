const GLYPHS = {
	F: [
		"███████╗",
		"██╔════╝",
		"█████╗  ",
		"██╔══╝  ",
		"██║     ",
		"╚═╝     ",
	],
	E: [
		"███████╗",
		"██╔════╝",
		"█████╗  ",
		"██╔══╝  ",
		"███████╗",
		"╚══════╝",
	],
	Y: [
		"██╗   ██╗",
		"╚██╗ ██╔╝",
		" ╚████╔╝ ",
		"  ╚██╔╝  ",
		"   ██║   ",
		"   ╚═╝   ",
	],
	N: [
		"███╗   ██╗",
		"████╗  ██║",
		"██╔██╗ ██║",
		"██║╚██╗██║",
		"██║ ╚████║",
		"╚═╝  ╚═══╝",
	],
	M: [
		"███╗   ███╗",
		"████╗ ████║",
		"██╔████╔██║",
		"██║╚██╔╝██║",
		"██║ ╚═╝ ██║",
		"╚═╝     ╚═╝",
	],
	A: [
		" █████╗ ",
		"██╔══██╗",
		"███████║",
		"██╔══██║",
		"██║  ██║",
		"╚═╝  ╚═╝",
	],
};

const WORD = ["F", "E", "Y", "N", "M", "A", "N"];

export const FEYNMAN_ASCII_LOGO = Array.from({ length: 6 }, (_, row) =>
	WORD.map((letter) => GLYPHS[letter][row]).join(" "),
);

export const FEYNMAN_ASCII_LOGO_TEXT = FEYNMAN_ASCII_LOGO.join("\n");

// Soft pastel diagonal gradient (rose -> amber -> sage -> teal -> sky -> lavender)
const GRADIENT_STOPS = [
	[218, 148, 148],
	[219, 184, 132],
	[167, 192, 138],
	[127, 187, 184],
	[132, 166, 212],
	[176, 146, 212],
];

const FALLBACK_256_STOPS = [174, 180, 150, 109, 110, 140];

function interpolateColor(t) {
	const clamped = Math.max(0, Math.min(1, t));
	const scaled = clamped * (GRADIENT_STOPS.length - 1);
	const idx = Math.min(Math.floor(scaled), GRADIENT_STOPS.length - 2);
	const frac = scaled - idx;
	const a = GRADIENT_STOPS[idx];
	const b = GRADIENT_STOPS[idx + 1];
	return [
		Math.round(a[0] + (b[0] - a[0]) * frac),
		Math.round(a[1] + (b[1] - a[1]) * frac),
		Math.round(a[2] + (b[2] - a[2]) * frac),
	];
}

export function renderFeynmanGradientLogo(options = {}) {
	const colorMode = options.colorMode ?? "truecolor";
	if (colorMode === "none") return [...FEYNMAN_ASCII_LOGO];
	const maxW = Math.max(...FEYNMAN_ASCII_LOGO.map((line) => [...line].length), 1);
	const rows = FEYNMAN_ASCII_LOGO.length;
	return FEYNMAN_ASCII_LOGO.map((line, row) => {
		const chars = [...line];
		let out = "";
		for (let col = 0; col < chars.length; col += 1) {
			const ch = chars[col];
			if (ch === " ") {
				out += " ";
				continue;
			}
			const t = (col / Math.max(1, maxW - 1)) * 0.84 + (row / Math.max(1, rows - 1)) * 0.16;
			if (colorMode === "256color") {
				const idx = Math.min(
					FALLBACK_256_STOPS.length - 1,
					Math.floor(Math.max(0, Math.min(1, t)) * FALLBACK_256_STOPS.length),
				);
				out += `\x1b[38;5;${FALLBACK_256_STOPS[idx]}m${ch}`;
			} else {
				const [r, g, b] = interpolateColor(t);
				out += `\x1b[38;2;${r};${g};${b}m${ch}`;
			}
		}
		return `${out}\x1b[0m`;
	});
}

export const FEYNMAN_LOGO_HTML = `<style>@import url('https://fonts.googleapis.com/css2?family=VT323&display=swap');.logo{width:auto!important;height:auto!important;margin-bottom:16px!important}</style><span style="font-family:'VT323',monospace;font-size:48px;color:#10b981">feynman</span>`;
