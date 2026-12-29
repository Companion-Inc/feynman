import {
	arrayValue, cleanQuery, doiUrl, numberValue, parseDoiQuery, recordValue,
	REQUEST_TIMEOUT_MS, safeLimit, SCIENCE_DB_SCHEMA, SCIENCE_DB_USER_AGENT, stringValue, withTimeout,
} from "./science-database-utils.js";

type PreprintServer = "biorxiv" | "medrxiv";
type SearchParams = { limit?: number; query: string; source: string };
type QueryOptions = {
	category?: string; cursor: number; dateFrom?: string; dateTo?: string; funderRorId?: string;
	interval: "m" | "y"; publisher?: string; recentCount?: number; recentDays?: number; searchText?: string; through?: string;
};

const PREPRINT_API_BASE = "https://api.biorxiv.org";
const PREPRINT_DOCS = ["https://api.biorxiv.org/", "https://api.biorxiv.org/pubs/help", "https://api.biorxiv.org/funder/help"];
const BIORXIV_CATEGORIES = [
	"animal behavior and cognition", "biochemistry", "bioengineering", "bioinformatics", "biophysics",
	"cancer biology", "cell biology", "clinical trials", "developmental biology", "ecology",
	"epidemiology", "evolutionary biology", "genetics", "genomics", "immunology",
	"microbiology", "molecular biology", "neuroscience", "paleontology", "pathology",
	"pharmacology and toxicology", "physiology", "plant biology", "scientific communication and education",
	"synthetic biology", "systems biology", "zoology",
] as const;

const preprintEndpoint = (path: string) => new URL(`${PREPRINT_API_BASE}${path}`);
const fetchJson = (url: URL) =>
	withTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
		const res = await fetch(url, { headers: { accept: "application/json", "user-agent": SCIENCE_DB_USER_AGENT }, signal });
		if (!res.ok) throw new Error(`Falha na solicitação à base de preprints: ${res.status} ${res.statusText}`);
		return recordValue(await res.json());
	});

function recentDateRange(days: number) {
	const end = new Date();
	const start = new Date(end);
	start.setUTCDate(end.getUTCDate() - days);
	return { dateFrom: start.toISOString().slice(0, 10), dateTo: end.toISOString().slice(0, 10) };
}

function optionValue(query: string, key: string): string | undefined {
	const raw = new RegExp(`(?:^|[\\s;])${key}=("[^"]+"|'[^']+'|[^\\s;]+)`, "i").exec(query)?.[1]?.trim();
	return raw ? raw.replace(/^["']|["']$/g, "") : undefined;
}

function parseNumberOption(query: string, key: string): number | undefined {
	const value = Number(optionValue(query, key));
	return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : undefined;
}

function parseQueryOptions(query: string): QueryOptions {
	const isDate = (v?: string): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
	const from = optionValue(query, "date_from") ?? optionValue(query, "from");
	const to = optionValue(query, "date_to") ?? optionValue(query, "to");
	const range = /(\d{4}-\d{2}-\d{2})\s*(?:\.\.|\/|:)\s*(\d{4}-\d{2}-\d{2})/.exec(query);
	const intervalRaw = (optionValue(query, "interval") ?? "").toLowerCase();
	return {
		category: optionValue(query, "category"),
		cursor: parseNumberOption(query, "cursor") ?? 0,
		dateFrom: isDate(from) && isDate(to) ? from : range?.[1],
		dateTo: isDate(from) && isDate(to) ? to : range?.[2],
		funderRorId: optionValue(query, "funder") ?? optionValue(query, "ror"),
		interval: intervalRaw === "yearly" || intervalRaw === "y" ? "y" : "m",
		publisher: optionValue(query, "publisher"),
		recentCount: parseNumberOption(query, "recent_count"),
		recentDays: parseNumberOption(query, "recent_days"),
		searchText: query
			.replace(/\b(?:date_from|date_to|from|to|category|cursor|recent_days|recent_count|interval|through|publisher|funder|ror)=("[^"]+"|'[^']+'|[^\s;]+)/gi, "")
			.replace(/\d{4}-\d{2}-\d{2}\s*(?:\.\.|\/|:)\s*\d{4}-\d{2}-\d{2}/g, "")
			.replace(/^(?:published|pubs|funder|ror|content-stats|content statistics|stats:content|usage-stats|usage statistics|stats:usage|categories)\s*:?\s*/i, "")
			.trim(),
		through: optionValue(query, "through"),
	};
}

const resolveWindow = (o: QueryOptions) => (o.dateFrom && o.dateTo ? { dateFrom: o.dateFrom, dateTo: o.dateTo } : recentDateRange(o.recentDays ?? (o.recentCount !== undefined ? 90 : 60)));
const totalFromPayload = (payload: Record<string, unknown>, fallback: number) => {
	const msg = Array.isArray(payload.messages) ? recordValue(payload.messages[0]) : recordValue(payload.messages);
	return numberValue(msg.total) ?? numberValue(msg.count) ?? fallback;
};
const categorySuffix = (category?: string) => (category ? `?category=${encodeURIComponent(category.trim().toLowerCase().replace(/\s+/g, "_"))}` : "");
const preprintMeta = (server: PreprintServer, query: string, searchMode: string, payload: Record<string, unknown>, provenance: Record<string, unknown>): Record<string, unknown> => ({
	schema: SCIENCE_DB_SCHEMA, source: server, query, searchMode, ...payload, provenance: { docs: PREPRINT_DOCS, ...provenance },
});

function normalizePreprintRecord(item: unknown, server: PreprintServer): Record<string, unknown>[] {
	const r = recordValue(item);
	const doi = stringValue(r.doi);
	if (!doi) return [];
	const version = stringValue(r.version);
	return [{
		doi, title: stringValue(r.title), authors: stringValue(r.authors), correspondingAuthor: stringValue(r.author_corresponding),
		correspondingInstitution: stringValue(r.author_corresponding_institution), date: stringValue(r.date), version,
		type: stringValue(r.type), license: stringValue(r.license), category: stringValue(r.category), abstract: stringValue(r.abstract),
		funding: arrayValue(r.funding), jatsXmlPath: stringValue(r["jats xml path"]), published: stringValue(r.published),
		server: stringValue(r.server) ?? server,
		url: `https://${server === "medrxiv" ? "www.medrxiv.org" : "www.biorxiv.org"}/content/${doi}${version ? `v${version}` : ""}`,
		doiUrl: doiUrl(doi),
	}];
}

function normalizePublishedRecord(item: unknown): Record<string, unknown> {
	const r = recordValue(item);
	const biorxivDoi = stringValue(r.biorxiv_doi);
	const publishedDoi = stringValue(r.published_doi);
	return {
		preprintDoi: biorxivDoi, publishedDoi, publishedJournal: stringValue(r.published_journal), preprintPlatform: stringValue(r.preprint_platform),
		preprintTitle: stringValue(r.preprint_title), preprintAuthors: stringValue(r.preprint_authors), preprintCategory: stringValue(r.preprint_category),
		preprintDate: stringValue(r.preprint_date), publishedDate: stringValue(r.published_date), preprintAbstract: stringValue(r.preprint_abstract),
		correspondingAuthor: stringValue(r.preprint_author_corresponding), correspondingInstitution: stringValue(r.preprint_author_corresponding_institution),
		preprintDoiUrl: doiUrl(biorxivDoi), publishedDoiUrl: doiUrl(publishedDoi),
	};
}

export async function searchPreprints(params: SearchParams, server: PreprintServer): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query);
	const options = parseQueryOptions(query);
	const limit = safeLimit(params.limit);

	if (/^categories$/i.test(query)) {
		return preprintMeta(server, query, "categories", { returned: BIORXIV_CATEGORIES.length, results: [...BIORXIV_CATEGORIES] }, { note: "O Feynman mantém uma cópia da lista de categorias temáticas do bioRxiv nos metadados do conector." });
	}
	if (/^(content-stats|content statistics|stats:content|usage-stats|usage statistics|stats:usage)\b/i.test(query)) {
		const isContent = /^(content-stats|content statistics|stats:content)\b/i.test(query);
		if (isContent && server !== "biorxiv") {
			throw new Error("Use source=biorxiv para obter estatísticas gerais do conteúdo do bioRxiv. Para estatísticas de uso de cada servidor (bioRxiv ou medRxiv), use usage-stats.");
		}
		const url = preprintEndpoint(isContent ? `/sum/${options.interval}/json` : `/usage/${options.interval}/${server}/json`);
		const payload = await fetchJson(url);
		const rowsKey = Object.keys(payload).find((key) => key !== "messages");
		const results = arrayValue(rowsKey ? payload[rowsKey] : []).map(recordValue).filter((row) => {
			if (!options.through) return true;
			const month = stringValue(row.month);
			if (month) return month.slice(0, 7) <= options.through.slice(0, 7);
			const year = numberValue(row.year);
			const throughYear = Number(options.through.slice(0, 4));
			return year === undefined || !Number.isFinite(throughYear) || year <= throughYear;
		});
		return preprintMeta(server, query, isContent ? "content-statistics" : "usage-statistics", { interval: options.interval === "y" ? "yearly" : "monthly", through: options.through, returned: results.length, results }, { endpoints: [url.toString()] });
	}
	if (/^(published|pubs)\b/i.test(query) || options.publisher) {
		const range = resolveWindow(options);
		if (options.publisher) {
			if (server !== "biorxiv") throw new Error("A busca de preprints publicados pelo prefixo da editora só está disponível no bioRxiv.");
			if (!/^10\.\d{4,9}$/.test(options.publisher)) throw new Error(`O prefixo da editora deve seguir o formato 10.1038. Valor recebido: ${options.publisher}.`);
		}
		const url = preprintEndpoint(options.publisher ? `/publisher/${options.publisher}/${range.dateFrom}/${range.dateTo}/${options.cursor}` : `/pubs/${server}/${range.dateFrom}/${range.dateTo}/${options.cursor}/json`);
		const payload = await fetchJson(url);
		const collection = arrayValue(payload.collection);
		const results = collection.map(normalizePublishedRecord).slice(0, limit);
		return preprintMeta(server, query, "published-preprints", { cursor: options.cursor, totalCount: totalFromPayload(payload, collection.length), returned: results.length, results }, { endpoints: [url.toString()] });
	}
	if (/^(funder|ror)\b/i.test(query) || options.funderRorId) {
		const range = resolveWindow(options);
		const raw = (((options.funderRorId ?? options.searchText ?? query).trim().split("/").pop()) ?? query).toLowerCase();
		const rorId = raw.replace(/^(?:funder|ror):\s*/i, "");
		if (!/^[0-9a-z]{9}$/.test(rorId)) throw new Error(`A consulta da instituição financiadora exige um ID ROR de 9 caracteres. Valor recebido: ${raw || query}.`);
		const url = preprintEndpoint(`/funder/${server}/${range.dateFrom}/${range.dateTo}/${rorId}/${options.cursor}/json${categorySuffix(options.category)}`);
		const payload = await fetchJson(url);
		const collection = arrayValue(payload.collection);
		const results = collection.flatMap((item) => normalizePreprintRecord(item, server)).slice(0, limit);
		return preprintMeta(server, query, "funder-ror", { rorId, cursor: options.cursor, totalCount: totalFromPayload(payload, collection.length), returned: results.length, results }, { endpoints: [url.toString()] });
	}

	const doi = parseDoiQuery(query);
	const range = resolveWindow(options);
	const cat = categorySuffix(options.category);
	let url = doi ? preprintEndpoint(`/details/${server}/${doi}/na/json`) : preprintEndpoint(`/details/${server}/${range.dateFrom}/${range.dateTo}/${options.cursor}/json${cat}`);
	if (!doi && options.recentCount !== undefined) {
		const first = await fetchJson(preprintEndpoint(`/details/${server}/${range.dateFrom}/${range.dateTo}/0/json${cat}`));
		const total = totalFromPayload(first, arrayValue(first.collection).length);
		url = preprintEndpoint(`/details/${server}/${range.dateFrom}/${range.dateTo}/${Math.max(total - options.recentCount, 0) + options.cursor}/json${cat}`);
	}
	const payload = await fetchJson(url);
	const collection = arrayValue(payload.collection);
	const normalized = collection.flatMap((item) => normalizePreprintRecord(item, server));
	const q = options.searchText?.toLowerCase();
	const results = (!doi && q ? normalized.filter((r) => [r.title, r.abstract, r.authors, r.category, r.doi].some((v) => String(v ?? "").toLowerCase().includes(q))) : normalized).slice(0, limit);
	return preprintMeta(server, query, doi ? "doi" : "recent-60-day-filter", { cursor: options.cursor, totalCount: totalFromPayload(payload, collection.length), returned: results.length, results }, { endpoints: [url.toString()] });
}
