import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec } from "../../metadata/commands.mjs";
import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";

const FEYNMAN_SERVICE_TIERS = ["auto", "default", "flex", "priority", "standard_only"] as const;
type FeynmanServiceTier = (typeof FEYNMAN_SERVICE_TIERS)[number];

const SERVICE_TIER_SET = new Set<string>(FEYNMAN_SERVICE_TIERS);
const PROVIDER_TIERS: Record<string, Set<FeynmanServiceTier>> = {
	openai: new Set(["auto", "default", "flex", "priority"]),
	"openai-codex": new Set(["auto", "default", "flex", "priority"]),
	anthropic: new Set(["auto", "standard_only"]),
};

const settingsPathForAgent = () => resolve(getAgentDir(), "settings.json");

function normalizeServiceTier(value: string | undefined): FeynmanServiceTier | undefined {
	const normalized = value?.trim().toLowerCase();
	return normalized && SERVICE_TIER_SET.has(normalized) ? (normalized as FeynmanServiceTier) : undefined;
}

function parseSettingsJson(settingsPath: string): unknown {
	return JSON.parse(readFileSync(settingsPath, "utf8").replace(/^\uFEFF/, ""));
}

function getConfiguredServiceTier(settingsPath: string): FeynmanServiceTier | undefined {
	try {
		const parsed = parseSettingsJson(settingsPath);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		return normalizeServiceTier((parsed as { serviceTier?: string }).serviceTier);
	} catch {
		return undefined;
	}
}

function setConfiguredServiceTier(settingsPath: string, tier: FeynmanServiceTier | undefined): void {
	const lang = resolveActiveLanguage({ settingsPath });
	let parsed: unknown;
	try {
		parsed = parseSettingsJson(settingsPath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") parsed = {};
		else {
			const detail = error instanceof Error ? error.message : String(error);
			throw new Error(
				t(
					`Invalid Feynman settings at ${settingsPath}: ${detail}. Fix the JSON or delete the file. The file was not changed.`,
					`Configurações inválidas do Feynman em ${settingsPath}: ${detail}. Corrija o JSON ou exclua o arquivo. O arquivo não foi alterado.`,
					lang,
				),
			);
		}
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(
			t(
				`Invalid Feynman settings at ${settingsPath}: expected a JSON object. The file was not changed.`,
				`Configurações inválidas do Feynman em ${settingsPath}: esperava-se um objeto JSON. O arquivo não foi alterado.`,
				lang,
			),
		);
	}
	const settings = parsed as Record<string, unknown>;
	if (tier) settings.serviceTier = tier;
	else delete settings.serviceTier;
	const dir = dirname(settingsPath);
	mkdirSync(dir, { recursive: true });
	const tempPath = join(dir, `.${randomUUID()}.tmp`);
	try {
		writeFileSync(tempPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
		renameSync(tempPath, settingsPath);
	} catch (error) {
		try { rmSync(tempPath, { force: true }); } catch {}
		throw error;
	}
}

export function registerServiceTierControls(pi: ExtensionAPI): void {
	pi.on("before_provider_request", (event, ctx) => {
		if (!ctx.model || !event.payload || typeof event.payload !== "object") return;
		const activeTier = normalizeServiceTier(process.env.FEYNMAN_SERVICE_TIER) ?? getConfiguredServiceTier(settingsPathForAgent());
		if (!activeTier || !PROVIDER_TIERS[ctx.model.provider]?.has(activeTier)) return;
		return { ...(event.payload as Record<string, unknown>), service_tier: activeTier };
	});

	pi.registerCommand("service-tier", {
		description: getExtensionCommandSpec("service-tier", "en")?.description ?? "View or set the provider service tier override used for supported models.",
		handler: async (args, ctx) => {
			const settingsPath = settingsPathForAgent();
			const lang = resolveActiveLanguage({ settingsPath });
			const trimmed = args.trim();
			let target: FeynmanServiceTier | null | undefined;
			if (!trimmed) {
				const current = getConfiguredServiceTier(settingsPath);
				if (!ctx.hasUI) return ctx.ui.notify(current ?? t("not set", "não definido", lang), "info");
				const options: Array<{ label: string; value: FeynmanServiceTier | null }> = [
					{
						label: current
							? t(`unset (current: ${current})`, `Remover ajuste (atual: ${current})`, lang)
							: t("unset (current)", "Sem ajuste (atual)", lang),
						value: null,
					},
					...FEYNMAN_SERVICE_TIERS.map((tier) => ({
						label: tier === current ? `${tier} (${t("current", "atual", lang)})` : tier,
						value: tier,
					})),
				];
				const selected = await ctx.ui.select(t("Select service tier", "Escolha o nível de serviço", lang), options.map((o) => o.label));
				if (!selected) return;
				target = options.find((o) => o.label === selected)?.value;
				if (target === undefined) return;
			} else if (trimmed === "unset" || trimmed === "clear" || trimmed === "off") {
				target = null;
			} else {
				target = normalizeServiceTier(trimmed);
				if (!target) {
					return ctx.ui.notify(
						t(
							"Use auto, default, flex, priority, standard_only, or unset.",
							"Use auto, default, flex, priority, standard_only ou unset.",
							lang,
						),
						"error",
					);
				}
			}
			setConfiguredServiceTier(settingsPath, target ?? undefined);
			ctx.ui.notify(
				target
					? t(`Service tier set to ${target}.`, `Nível de serviço definido como ${target}.`, lang)
					: t("Cleared service tier override.", "Configuração do nível de serviço removida.", lang),
				"info",
			);
		},
	});
}
