const SECTION_ALIASES: Record<string, string[]> = {
	abstract: ["abstract", "summary", "overview"],
	introduction: ["introduction", "background", "motivation"],
	methodology: ["methodology", "methods", "approach", "method"],
	experiments: ["experiments", "experimental setup", "evaluation setup", "setup"],
	results: ["results", "findings", "performance"],
	discussion: ["discussion", "analysis", "interpretation"],
	limitations: ["limitations", "limit", "weaknesses"],
	conclusion: ["conclusion", "conclusions", "closing"],
};

type SectionMap = Record<string, unknown>;
export type ExtractPaperSectionsResult = { requested: string[]; selected: SectionMap; missing: string[] };

const normalizeToken = (value: string): string =>
	value.trim().toLowerCase().replace(/^[#\s]+/, "").replace(/^[0-9]+(?:\.[0-9]+)*\s+/, "").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();

const toRecord = (value: unknown): Record<string, unknown> | undefined =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

function canonicalizeSection(value: string): string | undefined {
	const token = normalizeToken(value);
	return token ? Object.entries(SECTION_ALIASES).find(([, aliases]) => aliases.includes(token))?.[0] : undefined;
}

function pickObjectSections(content: unknown, requested: string[]): SectionMap {
	const selected: SectionMap = {};
	const record = toRecord(content);
	if (!record) return selected;
	for (const source of [record, toRecord(record.sections)].filter((r): r is Record<string, unknown> => Boolean(r))) {
		const entries = Object.entries(source);
		for (const section of requested) {
			if (section in selected) continue;
			const aliases = SECTION_ALIASES[section] ?? [section];
			const match = entries.find(([key]) => aliases.includes(normalizeToken(key)));
			if (match) selected[section] = match[1];
		}
	}
	return selected;
}

function pickTextSections(content: string, requested: string[]): SectionMap {
	const selected: SectionMap = {};
	const buffers = new Map<string, string[]>();
	let activeSection: string | undefined;
	for (const line of content.split(/\r?\n/)) {
		const maybeSection = canonicalizeSection(line);
		if (maybeSection && requested.includes(maybeSection)) {
			activeSection = maybeSection;
			if (!buffers.has(maybeSection)) buffers.set(maybeSection, []);
			continue;
		}
		if (activeSection && /^\s*(?:#{1,6}\s*)?(?:[0-9]+(?:\.[0-9]+)*\s+)?[A-Za-z][A-Za-z\s\-/]{2,80}:?\s*$/.test(line)) {
			activeSection = undefined;
		}
		if (activeSection) buffers.get(activeSection)?.push(line);
	}
	for (const section of requested) {
		const body = (buffers.get(section) ?? []).join("\n").trim();
		if (body) selected[section] = body;
	}
	return selected;
}

export function extractPaperSections(content: unknown, section?: string, sections?: string[]): ExtractPaperSectionsResult {
	const requested = [...new Set([section, ...(sections ?? [])].filter((v): v is string => typeof v === "string").map(canonicalizeSection).filter((v): v is string => Boolean(v)))];
	if (!requested.length) return { requested: [], selected: {}, missing: [] };
	const selected = typeof content === "string" ? pickTextSections(content, requested) : pickObjectSections(content, requested);
	return { requested, selected, missing: requested.filter((name) => !(name in selected)) };
}
