import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const SUPPORTED_LANGUAGES = ["en", "pt-BR"];
export const DEFAULT_LANGUAGE = "en";

export const LANGUAGE_LABELS = {
	en: "English",
	"pt-BR": "Português (Brasil)",
};

const LANGUAGE_ALIASES = new Map([
	["en", "en"],
	["en-us", "en"],
	["en_us", "en"],
	["english", "en"],
	["ingles", "en"],
	["inglês", "en"],
	["pt-br", "pt-BR"],
	["pt_br", "pt-BR"],
	["pt", "pt-BR"],
	["br", "pt-BR"],
	["portuguese", "pt-BR"],
	["portugues", "pt-BR"],
	["português", "pt-BR"],
]);

const PT_BR_AGENT_INSTRUCTION = [
	"Respond in Brazilian Portuguese (pt-BR) by default, including clarifying questions, progress updates, and generated research artifacts.",
	"If the user explicitly asks for another language, follow that request and pass the preference to any subagents.",
	"Translate section headings and explanations into natural pt-BR. Preserve literal quotes, original source titles, URLs, code, commands, file paths, identifiers, and required output schema tokens.",
	"Search sources in whatever language best covers the primary literature.",
].join("\n");

const changeListeners = new Set();

function expandHome(pathValue, home = homedir()) {
	if (pathValue === "~") return home;
	return /^~[\\/]/.test(pathValue) ? join(home, pathValue.slice(2)) : pathValue;
}

function parseJsonObject(source) {
	return JSON.parse(source.replace(/^\uFEFF/, ""));
}

export function normalizeLanguage(value) {
	if (typeof value !== "string") return undefined;
	return LANGUAGE_ALIASES.get(value.trim().toLowerCase());
}

export function resolveLanguageSettingsPath(env = process.env) {
	if (env.PI_CODING_AGENT_DIR?.trim()) {
		return resolve(expandHome(env.PI_CODING_AGENT_DIR.trim()), "settings.json");
	}
	const feynmanHome = resolve(expandHome(env.FEYNMAN_HOME ?? homedir()), ".feynman");
	return resolve(feynmanHome, "agent", "settings.json");
}

export function readConfiguredLanguage(settingsPath = resolveLanguageSettingsPath()) {
	try {
		const parsed = parseJsonObject(readFileSync(settingsPath, "utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		return normalizeLanguage(parsed.language);
	} catch {
		return undefined;
	}
}

export function resolveActiveLanguage(options = {}) {
	const override = normalizeLanguage(options.override);
	if (override) return override;
	const env = options.env ?? process.env;
	const fromEnv = normalizeLanguage(env.FEYNMAN_LANGUAGE);
	if (fromEnv) return fromEnv;
	const settingsPath = options.settingsPath ?? resolveLanguageSettingsPath(env);
	return readConfiguredLanguage(settingsPath) ?? DEFAULT_LANGUAGE;
}

export function setConfiguredLanguage(settingsPath, language) {
	let parsed;
	try {
		parsed = parseJsonObject(readFileSync(settingsPath, "utf8"));
	} catch (error) {
		if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
			parsed = {};
		} else {
			const detail = error instanceof Error ? error.message : String(error);
			const active = resolveActiveLanguage({ settingsPath });
			throw new Error(
				active === "pt-BR"
					? `Configurações inválidas do Feynman em ${settingsPath}: ${detail}. Corrija o JSON ou exclua o arquivo. O arquivo não foi alterado.`
					: `Invalid Feynman settings at ${settingsPath}: ${detail}. Fix the JSON or delete the file. The file was not changed.`,
			);
		}
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		const active = resolveActiveLanguage({ settingsPath });
		throw new Error(
			active === "pt-BR"
				? `Configurações inválidas do Feynman em ${settingsPath}: esperava-se um objeto JSON. O arquivo não foi alterado.`
				: `Invalid Feynman settings at ${settingsPath}: expected a JSON object. The file was not changed.`,
		);
	}

	const normalized = language === undefined ? undefined : normalizeLanguage(language);
	if (language !== undefined && !normalized) {
		throw new Error(`Unsupported language: ${language}. Use one of: ${SUPPORTED_LANGUAGES.join(", ")}.`);
	}

	const next = { ...parsed };
	if (normalized) next.language = normalized;
	else delete next.language;

	const dir = dirname(settingsPath);
	mkdirSync(dir, { recursive: true });
	const tempPath = join(dir, `.${randomUUID()}.tmp`);
	try {
		writeFileSync(tempPath, JSON.stringify(next, null, 2) + "\n", "utf8");
		renameSync(tempPath, settingsPath);
	} catch (error) {
		try {
			rmSync(tempPath, { force: true });
		} catch {}
		throw error;
	}

	const effective = normalized ?? resolveActiveLanguage({ settingsPath });
	notifyLanguageChange(effective);
	return effective;
}

export function t(en, ptBR, lang = resolveActiveLanguage()) {
	return lang === "pt-BR" ? ptBR : en;
}

export function getAgentLanguageInstruction(lang = resolveActiveLanguage()) {
	return lang === "pt-BR" ? PT_BR_AGENT_INSTRUCTION : undefined;
}

export function onLanguageChange(listener) {
	changeListeners.add(listener);
	return () => {
		changeListeners.delete(listener);
	};
}

export function notifyLanguageChange(lang = resolveActiveLanguage()) {
	for (const listener of changeListeners) {
		try {
			listener(lang);
		} catch {}
	}
}
