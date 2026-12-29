import { createModelRuntime } from "./registry.js";

type ModelRecord = { provider: string; id: string; name?: string };
type ResearchModelPreference = { matches: (model: ModelRecord) => boolean; reason: string };
type CurrentFamilyPreference = { family: string; version: number[]; qualityRank: number; reason: string };

export type ProviderStatus = { id: string; label: string; supportedModels: number; availableModels: number; configured: boolean; current: boolean; recommended: boolean };
export type ModelStatusSnapshot = { current?: string; currentValid: boolean; recommended?: string; recommendationReason?: string; availableModels: string[]; providers: ProviderStatus[]; guidance: string[] };

const PRO_CLASS_MODEL_PATTERN = /(?:^|[-_.:/])pro(?:$|[-_.:/])/i;
const NON_PREMIUM_PRO_MODEL_IDS = new Set([
	"accounts/fireworks/models/deepseek-v4-pro",
	"accounts/fireworks/models/deepseek-v4-pro-0813",
	"deepseek-ai/deepseek-v4-pro",
	"deepseek-ai/deepseek-v4-pro-0813",
	"deepseek/deepseek-v4-pro",
	"deepseek/deepseek-v4-pro-0813",
	"deepseek-v4-pro",
	"deepseek-v4-pro-0813",
	"solar-pro-4",
	"solar-pro-4-contributor",
	"upstage/solar-pro-4",
	"upstage/solar-pro-4-contributor",
]);
const PROVIDER_LABELS: Record<string, string> = {
	anthropic: "Anthropic", openai: "OpenAI", "openai-codex": "OpenAI Codex", openrouter: "OpenRouter", google: "Google",
	"google-ai-ultra": "Google AI Ultra", "google-gemini-cli": "Google Gemini CLI", zai: "Z.AI / GLM", minimax: "MiniMax", "minimax-cn": "MiniMax (China)",
	"github-copilot": "GitHub Copilot", "vercel-ai-gateway": "Vercel AI Gateway", opencode: "OpenCode", "opencode-go": "OpenCode Go", radius: "Radius",
	"kimi-coding": "Kimi / Moonshot", xai: "xAI", groq: "Groq", mistral: "Mistral", cerebras: "Cerebras",
	huggingface: "Hugging Face", "amazon-bedrock": "Amazon Bedrock", azure: "Azure OpenAI", litellm: "LiteLLM Proxy",
};
const PROVIDER_SORT_ORDER = ["anthropic", "openai", "openai-codex", "opencode", "opencode-go", "radius", "google", "google-ai-ultra", "openrouter", "zai", "kimi-coding", "minimax", "minimax-cn", "github-copilot", "vercel-ai-gateway"];
const GPT_SUFFIX_RANK: Record<string, number> = { terra: 0, "chat-latest": 2, "codex-max": 3, codex: 4, "codex-mini": 8, luna: 9, mini: 9, nano: 10 };

const modelSpec = (m: ModelRecord) => `${m.provider}/${m.id}`;
const exactModel = (spec: string, reason: string): ResearchModelPreference => ({ matches: (m) => modelSpec(m) === spec, reason });
const familyModel = (provider: string, pattern: RegExp, reason: string): ResearchModelPreference => ({ matches: (m) => m.provider === provider && pattern.test(m.id), reason });

const RESEARCH_MODEL_PREFERENCES: ResearchModelPreference[] = [
	familyModel("anthropic", /^claude-opus-\d+(?:-\d+)*$/i, "Claude Opus mais recente com autenticação para pesquisas com muitas fontes"),
	familyModel("anthropic", /^claude-sonnet-\d+(?:-\d+)*$/i, "Claude Sonnet mais recente com autenticação para pesquisas iterativas"),
	familyModel("openai", /^gpt-\d+(?:\.\d+)*(?:-.+)?$/i, "GPT da OpenAI mais recente com autenticação para síntese de pesquisas"),
	familyModel("openai-codex", /^gpt-\d+(?:\.\d+)*(?:-.+)?$/i, "GPT mais recente com autenticação pelo OpenAI Codex"),
	familyModel("opencode", /^claude-opus-\d+(?:-\d+)*$/i, "Claude Opus mais recente do OpenCode Zen para pesquisas com muitas fontes"),
	familyModel("opencode", /^claude-sonnet-\d+(?:-\d+)*$/i, "Claude Sonnet mais recente do OpenCode Zen para pesquisas iterativas"),
	familyModel("opencode", /^gpt-\d+(?:\.\d+)*(?:-.+)?$/i, "GPT mais recente do OpenCode Zen para quando não há acesso direto à OpenAI"),
	familyModel("radius", /^claude-opus-\d+(?:-\d+)*$/i, "Claude Opus mais recente do Radius para pesquisas com muitas fontes"),
	familyModel("radius", /^claude-sonnet-\d+(?:-\d+)*$/i, "Claude Sonnet mais recente do Radius para pesquisas iterativas"),
	familyModel("radius", /^gpt-\d+(?:\.\d+)*(?:-.+)?$/i, "GPT mais recente do Radius para quando não há acesso direto à OpenAI"),
	familyModel("github-copilot", /^claude-opus-\d+(?:[.-]\d+)*$/i, "Claude Opus mais recente disponível no GitHub Copilot"),
	familyModel("github-copilot", /^claude-sonnet-\d+(?:[.-]\d+)*$/i, "Claude Sonnet mais recente disponível no GitHub Copilot"),
	familyModel("github-copilot", /^gpt-\d+(?:\.\d+)*(?:-.+)?$/i, "GPT mais recente disponível no GitHub Copilot"),
	exactModel("opencode/kimi-k2.7-code", "boa alternativa do OpenCode Zen para programação e pesquisa"),
	exactModel("opencode/minimax-m2.7", "boa alternativa do OpenCode Zen para pesquisas com muitas fontes"),
	exactModel("opencode-go/kimi-k3", "modelo recomendado do OpenCode Go para programação e pesquisa"),
	exactModel("opencode-go/kimi-k2.7-code", "modelo recomendado do OpenCode Go para programação e pesquisa"),
	exactModel("opencode-go/minimax-m4", "boa alternativa do OpenCode Go para pesquisas com muitas fontes"),
	exactModel("opencode-go/minimax-m3", "boa alternativa do OpenCode Go para pesquisas com muitas fontes"),
	exactModel("opencode-go/qwen3.7-max", "boa alternativa do OpenCode Go para pesquisas com muitas fontes"),
	exactModel("opencode-go/glm-5.1", "boa alternativa do OpenCode Go para pesquisas com GLM"),
	exactModel("opencode-go/minimax-m2.7", "boa alternativa do OpenCode Go para pesquisas com MiniMax"),
	familyModel("openrouter", /^openai\/gpt-\d+(?:\.\d+)*(?:-.+)?$/i, "GPT mais recente do OpenRouter para quando não há acesso direto à OpenAI"),
	exactModel("minimax/MiniMax-M4", "modelo principal do MiniMax para síntese de pesquisas"),
	exactModel("minimax-cn/MiniMax-M4", "modelo principal do MiniMax para síntese de pesquisas"),
	exactModel("minimax/MiniMax-M3", "boa alternativa para pesquisas quando o modelo disponível é o MiniMax"),
	exactModel("minimax/MiniMax-M3.1-Flash", "alternativa rápida para pesquisas com o MiniMax"),
	exactModel("minimax/MiniMax-M2.7", "boa alternativa para pesquisas quando o modelo disponível é o MiniMax"),
	exactModel("minimax/MiniMax-M2.7-highspeed", "boa alternativa para pesquisas quando o modelo disponível é o MiniMax"),
	exactModel("kimi-coding/kimi-for-coding", "ID estável do Kimi Coding Plan, vinculado automaticamente ao modelo mais recente"),
];

export function isProClassModelSpec(spec: string | undefined): boolean {
	const normalized = spec?.trim().replace(/^([^/:]+):(.+)$/, "$1/$2");
	if (!normalized) return false;
	const slash = normalized.indexOf("/");
	return !NON_PREMIUM_PRO_MODEL_IDS.has((slash === -1 ? normalized : normalized.slice(slash + 1)).toLowerCase()) && PRO_CLASS_MODEL_PATTERN.test(normalized);
}

const isProClassModel = (m: ModelRecord) => isProClassModelSpec(modelSpec(m));
const isPremiumModel = (m: ModelRecord) => isProClassModel(m) || /^claude-fable-/i.test(m.id);
const compareRank = (l: number, r: number) => (l === r ? 0 : l === -1 ? 1 : r === -1 ? -1 : l - r);

function currentFamilyPreference(model: ModelRecord): CurrentFamilyPreference | undefined {
	const claude = /^claude-(opus|sonnet)-(\d+(?:[.-]\d+)*)$/i.exec(model.id);
	if (claude) {
		const family = claude[1]!.toLowerCase();
		const parts = claude[2]!.split(/[.-]/);
		const dated = parts.length >= 2 && /^\d{8}$/.test(parts[parts.length - 1]!);
		const base = (dated ? parts.slice(0, -1) : parts).map(Number);
		return {
			family: `${model.provider}/claude-${family}`,
			version: dated && base.length === 1 ? [base[0]!, 0] : base,
			qualityRank: dated ? 1 : 0,
			reason: family === "opus" ? "Claude Opus mais recente com autenticação para pesquisas com muitas fontes" : "Claude Sonnet mais recente com autenticação para pesquisas iterativas",
		};
	}
	const gpt = /^(?:openai\/)?gpt-(\d+(?:\.\d+)*)(?:-(.+))?$/i.exec(model.id);
	if (gpt && ((model.provider === "openrouter" && model.id.toLowerCase().startsWith("openai/")) || (!model.id.includes("/") && ["openai", "openai-codex", "opencode", "radius", "github-copilot"].includes(model.provider)))) {
		const suffix = gpt[2]?.toLowerCase();
		return {
			family: model.provider === "openrouter" ? "openrouter/openai-gpt" : `${model.provider}/gpt`,
			version: gpt[1]!.split(".").map(Number),
			qualityRank: suffix ? (GPT_SUFFIX_RANK[suffix] ?? 5) : 1,
			reason: model.provider === "openrouter" ? "GPT mais recente do OpenRouter para quando não há acesso direto à OpenAI" : model.provider === "openai" ? "GPT da OpenAI mais recente com autenticação para síntese de pesquisas" : "GPT mais recente com autenticação por este provedor",
		};
	}
	const isGeminiProvider = model.provider === "google" || model.provider === "google-ai-ultra" || model.provider === "opencode" || model.provider === "radius";
	if (isGeminiProvider && /^gemini-helium$/i.test(model.id)) {
		return {
			family: `${model.provider}/gemini`,
			version: [4, 1],
			qualityRank: 4,
			reason: "Gemini mais recente com autenticação fora da linha Pro para pesquisas em geral",
		};
	}
	const gemini = /^gemini-(\d+(?:\.\d+)*)(?:-(.+))?$/i.exec(model.id);
	if (gemini && isGeminiProvider) {
		const s = gemini[2]?.toLowerCase();
		return {
			family: `${model.provider}/gemini`,
			version: gemini[1]!.split(".").map(Number),
			qualityRank: s?.includes("pro") ? 99 : s?.includes("flash-lite") ? 6 : s?.includes("flash") ? 5 : s?.includes("lite") ? 7 : 4,
			reason: "Gemini mais recente com autenticação fora da linha Pro para pesquisas em geral",
		};
	}
	return undefined;
}

function compareByResearchPreference(left: ModelRecord, right: ModelRecord): number {
	const leftPro = isProClassModel(left);
	if (leftPro !== isProClassModel(right)) return leftPro ? 1 : -1;
	const lf = currentFamilyPreference(left), rf = currentFamilyPreference(right);
	if (lf && rf && lf.family === rf.family) {
		if (lf.qualityRank !== rf.qualityRank) return lf.qualityRank - rf.qualityRank;
		for (let i = 0; i < Math.max(lf.version.length, rf.version.length); i += 1) {
			const diff = (rf.version[i] ?? 0) - (lf.version[i] ?? 0);
			if (diff !== 0) return diff;
		}
		return modelSpec(left).localeCompare(modelSpec(right));
	}
	const prefDiff = compareRank(RESEARCH_MODEL_PREFERENCES.findIndex((e) => e.matches(left)), RESEARCH_MODEL_PREFERENCES.findIndex((e) => e.matches(right)));
	if (prefDiff !== 0) return prefDiff;
	const providerDiff = compareRank(PROVIDER_SORT_ORDER.indexOf(left.provider), PROVIDER_SORT_ORDER.indexOf(right.provider));
	return providerDiff !== 0 ? providerDiff : modelSpec(left).localeCompare(modelSpec(right));
}

export const choosePreferredModelRecord = <T extends ModelRecord>(available: T[]): T | undefined =>
	available.filter((m) => !isPremiumModel(m)).slice().sort(compareByResearchPreference)[0];

const recommendationFor = (preferred: ModelRecord | undefined) =>
	preferred ? { spec: modelSpec(preferred), reason: RESEARCH_MODEL_PREFERENCES.find((e) => e.matches(preferred))?.reason ?? currentFamilyPreference(preferred)?.reason ?? "melhor alternativa entre os modelos autenticados para pesquisa" } : undefined;

export const getAuthenticatedModelRecords = async (authPath: string): Promise<ModelRecord[]> =>
	(await (await createModelRuntime(authPath)).getAvailable()).map(({ provider, id, name }) => ({ provider, id, name }));

export const getAvailableModelRecords = async (authPath: string): Promise<ModelRecord[]> =>
	(await getAuthenticatedModelRecords(authPath)).filter((m) => !isProClassModel(m));

export const getSupportedModelRecords = async (authPath: string): Promise<ModelRecord[]> =>
	(await createModelRuntime(authPath)).getModels().map(({ provider, id, name }) => ({ provider, id, name }));

export const chooseRecommendedModel = async (authPath: string) => recommendationFor(choosePreferredModelRecord(await getAvailableModelRecords(authPath)));

export function buildModelStatusSnapshotFromRecords(supported: ModelRecord[], available: ModelRecord[], current: string | undefined): ModelStatusSnapshot {
	const nonProAvailable = available.filter((m) => !isProClassModel(m));
	const availableSpecs = nonProAvailable.slice().sort(compareByResearchPreference).map(modelSpec);
	const recommended = recommendationFor(choosePreferredModelRecord(nonProAvailable));
	const currentValid = Boolean(current && availableSpecs.includes(current));

	const providerMap = new Map<string, ProviderStatus>();
	const touch = (id: string) => {
		let entry = providerMap.get(id);
		if (!entry) providerMap.set(id, (entry = { id, label: PROVIDER_LABELS[id] ?? id, supportedModels: 0, availableModels: 0, configured: false, current: Boolean(current?.startsWith(`${id}/`)), recommended: Boolean(recommended?.spec.startsWith(`${id}/`)) }));
		return entry;
	};
	for (const m of supported) touch(m.provider).supportedModels += 1;
	for (const m of nonProAvailable) { const e = touch(m.provider); e.availableModels += 1; e.configured = true; }

	const guidance: string[] = [];
	if (nonProAvailable.length === 0) {
		guidance.push(...(available.length > 0
			? ["Nenhum modelo autenticado do Pi está aprovado para uso. Os modelos premium da linha Pro estão desativados no Feynman.", "Configure um modelo de pesquisa aprovado e execute `feynman model list` novamente."]
			: ["Nenhum modelo autenticado do Pi disponível até agora.", "Execute `feynman model login <provedor>` (OAuth) ou configure uma chave de API em uma variável de ambiente, em auth.json ou, para provedores personalizados, em models.json.", "Após a autenticação, execute `feynman model list` novamente."]));
	} else if (!current) {
		guidance.push(
			recommended ? `Nenhum modelo padrão de pesquisa definido. Recomendação: ${recommended.spec}.` : "Nenhum modelo padrão de pesquisa definido. Não há modelos aprovados disponíveis para seleção automática.",
			"Escolha um modelo em `feynman model list` e execute `feynman model set <provedor/modelo>`.",
		);
	} else if (!currentValid) {
		guidance.push(
			`Modelo padrão configurado indisponível: ${current}.`,
			recommended ? `Mude para o modelo de pesquisa recomendado: ${recommended.spec}.` : "Configure um modelo de pesquisa aprovado antes de usar a seleção automática.",
		);
	}

	const providers = Array.from(providerMap.values()).sort((l, r) =>
		l.configured !== r.configured ? (l.configured ? -1 : 1)
			: l.current !== r.current ? (l.current ? -1 : 1)
				: l.recommended !== r.recommended ? (l.recommended ? -1 : 1)
					: compareRank(PROVIDER_SORT_ORDER.indexOf(l.id), PROVIDER_SORT_ORDER.indexOf(r.id)) || l.label.localeCompare(r.label),
	);
	return { current, currentValid, recommended: recommended?.spec, recommendationReason: recommended?.reason, availableModels: availableSpecs, providers, guidance };
}
