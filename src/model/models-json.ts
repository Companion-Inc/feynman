import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { t } from "../../metadata/i18n.mjs";
import { parseJsonText } from "../config/json-file.js";

const UNSAFE_PROVIDER_ID = /[./\\]/;
const BARE_ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

type ModelsJson = { providers?: Record<string, Record<string, unknown>> };
type Result<T = undefined> = T extends undefined ? { ok: true } | { ok: false; error: string } : { ok: true; value: T } | { ok: false; error: string };

export type ProviderConfigPatch = {
	baseUrl?: string;
	apiKey?: string;
	api?: string;
	authHeader?: boolean;
	headers?: Record<string, string>;
	models?: Array<{ id: string }>;
};

function readModelsJson(modelsJsonPath: string): Result<ModelsJson> {
	if (!existsSync(modelsJsonPath)) return { ok: true, value: { providers: {} } };
	try {
		const raw = readFileSync(modelsJsonPath, "utf8");
		if (!raw.replace(/^\uFEFF/, "").trim()) return { ok: true, value: { providers: {} } };
		const parsed = parseJsonText(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: t(`Invalid models.json (expected an object): ${modelsJsonPath}`, `models.json inválido (esperava-se um objeto): ${modelsJsonPath}`) };
		return { ok: true, value: parsed as ModelsJson };
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { ok: false, error: t(`Failed to read models.json: ${detail}`, `Falha ao ler models.json: ${detail}`) };
	}
}

function writeModelsJson(modelsJsonPath: string, next: ModelsJson): Result {
	try {
		mkdirSync(dirname(modelsJsonPath), { recursive: true });
		writeFileSync(modelsJsonPath, JSON.stringify(next, null, 2) + "\n", "utf8");
		try { chmodSync(modelsJsonPath, 0o600); } catch {}
		return { ok: true };
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { ok: false, error: t(`Failed to write models.json: ${detail}`, `Falha ao gravar models.json: ${detail}`) };
	}
}

export const upsertProviderBaseUrl = (modelsJsonPath: string, providerId: string, baseUrl: string): Result =>
	upsertProviderConfig(modelsJsonPath, providerId, { baseUrl });

export function upsertProviderConfig(modelsJsonPath: string, providerId: string, patch: ProviderConfigPatch): Result {
	if (!providerId || typeof providerId !== "string") return { ok: false, error: t("provider id must be a non-empty string", "O ID do provedor deve ser um texto não vazio") };
	if (UNSAFE_PROVIDER_ID.test(providerId)) return { ok: false, error: t(`provider id "${providerId}" contains unsafe characters (dots or slashes)`, `O ID do provedor "${providerId}" contém caracteres não permitidos (pontos ou barras)`) };
	const loaded = readModelsJson(modelsJsonPath);
	if (!loaded.ok) return loaded;
	const providers = { ...(loaded.value.providers && typeof loaded.value.providers === "object" ? loaded.value.providers : {}) };
	const current = providers[providerId] && typeof providers[providerId] === "object" ? providers[providerId] : {};
	const definedPatch = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
	providers[providerId] = { ...current, ...definedPatch };
	return writeModelsJson(modelsJsonPath, { ...loaded.value, providers });
}

export const apiKeyReference = (value: string): string => (BARE_ENV_NAME.test(value) ? `$${value}` : value);

export function migrateBareEnvApiKeys(modelsJsonPath: string): string[] {
	if (!existsSync(modelsJsonPath)) return [];
	const read = readModelsJson(modelsJsonPath);
	if (!read.ok) return [];
	const providers = { ...(read.value.providers ?? {}) };
	const migrated = Object.keys(providers).filter((id) => {
		const apiKey = (providers[id] as { apiKey?: unknown } | undefined)?.apiKey;
		return typeof apiKey === "string" && BARE_ENV_NAME.test(apiKey);
	});
	if (migrated.length === 0) return [];
	for (const id of migrated) {
		const provider = providers[id] as { apiKey: string };
		providers[id] = { ...provider, apiKey: apiKeyReference(provider.apiKey) } as (typeof providers)[string];
	}
	return writeModelsJson(modelsJsonPath, { ...read.value, providers }).ok ? migrated : [];
}
