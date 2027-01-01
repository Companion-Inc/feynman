import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";
import { readJsonFile } from "../config/json-file.js";

export const FEYNMAN_SERVICE_TIERS = [
	"auto",
	"default",
	"flex",
	"priority",
	"standard_only",
] as const;

export type FeynmanServiceTier = (typeof FEYNMAN_SERVICE_TIERS)[number];

const SERVICE_TIER_SET = new Set<string>(FEYNMAN_SERVICE_TIERS);
const OPENAI_SERVICE_TIERS = new Set<FeynmanServiceTier>(["auto", "default", "flex", "priority"]);
const ANTHROPIC_SERVICE_TIERS = new Set<FeynmanServiceTier>(["auto", "standard_only"]);

// serviceTier is Feynman's key; Pi's SettingsManager has no getter or setter for it, so it is read and written directly.
function readSettings(settingsPath: string): Record<string, unknown> {
	try {
		const parsed = readJsonFile(settingsPath);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

function readSettingsForWrite(settingsPath: string): Record<string, unknown> {
	const lang = resolveActiveLanguage({ settingsPath });
	let parsed: unknown;
	try {
		parsed = readJsonFile(settingsPath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return {};
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(t(
			`Invalid Feynman settings at ${settingsPath}: ${detail}. Fix the JSON or delete the file. The file was not changed.`,
			`Configurações inválidas do Feynman em ${settingsPath}: ${detail}. Corrija o JSON ou exclua o arquivo. O arquivo não foi alterado.`,
			lang,
		));
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(t(
			`Invalid Feynman settings at ${settingsPath}: expected a JSON object. The file was not changed.`,
			`Configurações inválidas do Feynman em ${settingsPath}: esperava-se um objeto JSON. O arquivo não foi alterado.`,
			lang,
		));
	}
	return parsed as Record<string, unknown>;
}

export function normalizeServiceTier(value: string | undefined): FeynmanServiceTier | undefined {
	if (!value) return undefined;
	const normalized = value.trim().toLowerCase();
	return SERVICE_TIER_SET.has(normalized) ? (normalized as FeynmanServiceTier) : undefined;
}

export function getConfiguredServiceTier(settingsPath: string): FeynmanServiceTier | undefined {
	const settings = readSettings(settingsPath);
	return normalizeServiceTier(typeof settings.serviceTier === "string" ? settings.serviceTier : undefined);
}

export function setConfiguredServiceTier(settingsPath: string, tier: FeynmanServiceTier | undefined): void {
	const settings = readSettingsForWrite(settingsPath);
	if (tier) {
		settings.serviceTier = tier;
	} else {
		delete settings.serviceTier;
	}

	const dir = dirname(settingsPath);
	mkdirSync(dir, { recursive: true });
	const tempPath = join(dir, `.${randomUUID()}.tmp`);
	try {
		writeFileSync(tempPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
		renameSync(tempPath, settingsPath);
	} catch (error) {
		try {
			rmSync(tempPath, { force: true });
		} catch {}
		throw error;
	}
}

export function resolveActiveServiceTier(settingsPath: string): FeynmanServiceTier | undefined {
	return normalizeServiceTier(process.env.FEYNMAN_SERVICE_TIER) ?? getConfiguredServiceTier(settingsPath);
}

export function resolveProviderServiceTier(
	provider: string | undefined,
	tier: FeynmanServiceTier | undefined,
): FeynmanServiceTier | undefined {
	if (!provider || !tier) return undefined;
	if ((provider === "openai" || provider === "openai-codex") && OPENAI_SERVICE_TIERS.has(tier)) {
		return tier;
	}
	if (provider === "anthropic" && ANTHROPIC_SERVICE_TIERS.has(tier)) {
		return tier;
	}
	return undefined;
}
