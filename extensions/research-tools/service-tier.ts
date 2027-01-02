import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";

import { getExtensionCommandSpec } from "../../metadata/commands.mjs";
import { resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";
import { openFeynmanPicker } from "./picker.js";

const FEYNMAN_SERVICE_TIERS = ["auto", "default", "flex", "priority", "standard_only"] as const;
type FeynmanServiceTier = (typeof FEYNMAN_SERVICE_TIERS)[number];

const SERVICE_TIER_SET = new Set<string>(FEYNMAN_SERVICE_TIERS);
const PROVIDER_TIERS: Record<string, Set<FeynmanServiceTier>> = {
	openai: new Set(["auto", "default", "flex", "priority"]),
	"openai-codex": new Set(["auto", "default", "flex", "priority"]),
	anthropic: new Set(["auto", "standard_only"]),
};

const TIER_DESCRIPTIONS: Record<FeynmanServiceTier, [string, string]> = {
	auto: ["Let the provider pick the service tier.", "Deixa o provedor escolher o nível de serviço."],
	default: ["Standard OpenAI throughput and latency.", "Vazão e latência padrão da OpenAI."],
	flex: ["Lower-cost flexible capacity (OpenAI).", "Capacidade flexível mais barata (OpenAI)."],
	priority: ["Higher-priority lower-latency processing (OpenAI).", "Processamento prioritário de menor latência (OpenAI)."],
	standard_only: ["Standard-only Anthropic tier.", "Apenas nível padrão na Anthropic."],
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

function tierCompatibilityBadge(provider: string | undefined, tier: FeynmanServiceTier, isCurrent: boolean, lang: FeynmanLanguage): string | undefined {
	const supported = provider ? PROVIDER_TIERS[provider]?.has(tier) : undefined;
	const parts: string[] = [];
	if (isCurrent) parts.push(t("current", "atual", lang));
	if (supported === false) parts.push(t(`not on ${provider}`, `indisp. em ${provider}`, lang));
	return parts.length > 0 ? parts.join(" · ") : undefined;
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
				const provider = ctx.model?.provider;
				const picked = await openFeynmanPicker<FeynmanServiceTier | null>(ctx, {
					title: t("Select service tier", "Escolha o nível de serviço", lang),
					subtitle: provider
						? t(`Active provider: ${provider}`, `Provedor ativo: ${provider}`, lang)
						: undefined,
					searchable: false,
					initialValue: current ?? null,
					lang,
					items: [
						{
							value: null,
							label: "unset",
							description: t("Clear override and use provider default.", "Remove o ajuste e usa o padrão do provedor.", lang),
							badge: current ? undefined : t("current", "atual", lang),
						},
						...FEYNMAN_SERVICE_TIERS.map((tier) => ({
							value: tier,
							label: tier,
							description: t(TIER_DESCRIPTIONS[tier][0], TIER_DESCRIPTIONS[tier][1], lang),
							badge: tierCompatibilityBadge(provider, tier, tier === current, lang),
						})),
					],
				});
				if (picked === undefined) return;
				target = picked;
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
