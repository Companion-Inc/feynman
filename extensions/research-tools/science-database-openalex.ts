import { createRequestPacer } from "./request-pacer.js";
import {
	arrayValue, booleanValue, cleanQuery, numberValue, parseDoiQuery, parseKeyValueQuery, parseRetryAfterMs,
	recordValue, REQUEST_TIMEOUT_MS, safeLimit, SCIENCE_DB_SCHEMA, SCIENCE_DB_USER_AGENT, ScienceDatabaseRequestError, sleep, stringValue, withTimeout,
} from "./science-database-utils.js";

export type OpenAlexScienceDatabaseSource = "openalex";
type SearchParams = { limit?: number; query: string; source: OpenAlexScienceDatabaseSource };
type FetchResult = { credentialStatus: string; endpoint: string; payload: unknown; usingApiKey: boolean };
type ResolvedWork = { claimants?: Array<Record<string, unknown>>; credentialStatus: string; endpoints: string[]; payload: Record<string, unknown>; resolutionNote?: string; workId: string };

const OPENALEX_BASE = "https://api.openalex.org";
const MAX_EXACT_RECORDS = 50;
const SEMANTIC_MIN_GAP_MS = 1100;
const MAX_RETRY_WAIT_MS = 5000;
const OPEN_ABSTRACT_LICENSES = new Set(["cc-by", "cc-by-sa", "cc0", "public-domain"]);
const OPENALEX_DOCS = [
	"https://developers.openalex.org/api-reference/introduction",
	"https://developers.openalex.org/api-reference/authentication",
	"https://developers.openalex.org/api-reference/works",
	"https://developers.openalex.org/api-entities/works/work-object",
];
export const OPENALEX_API_KEY_HINT = "Obtenha uma chave de API gratuita do OpenAlex em https://openalex.org/settings/api e defina OPENALEX_API_KEY. As solicitações anônimas compartilham uma cota diária pequena.";
const OPENALEX_ENTITY_SEARCH: Record<string, [string, string]> = {
	works: ["a obra", "openalex_search_works:<título ou tema>"],
	authors: ["o autor", "openalex_search_authors:<nome>"],
	sources: ["a fonte", "sources:<nome>"],
};

const semanticPacer = createRequestPacer();

export const isOpenAlexScienceDatabaseSource = (source: string): source is OpenAlexScienceDatabaseSource => source === "openalex";

const endpointPath = (path: string, params?: Record<string, string | undefined>): URL => {
	const url = new URL(`${OPENALEX_BASE}${path.startsWith("/") ? path : `/${path}`}`);
	for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) url.searchParams.set(k, v);
	return url;
};
const openAlexApiKey = () => process.env.OPENALEX_API_KEY?.trim() || undefined;
const stripModePrefix = (query: string, pattern: RegExp) => query.replace(pattern, "").trim();
const shortOpenAlexId = (value: unknown) => {
	const raw = stringValue(value);
	return raw ? raw.split("/").pop() || raw : undefined;
};
const doiValue = (value: unknown) => stringValue(value)?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
const displayNames = (value: unknown, max: number) =>
	arrayValue(value).map((item) => stringValue(recordValue(item).display_name)).filter((v): v is string => Boolean(v)).slice(0, max);

export function openAlexRequestFailure(status: number, statusText: string, snippet: string, usingApiKey: boolean, url?: URL): Error {
	const lookup = status === 404 ? url?.pathname.match(/^\/(works|authors|sources)\/([^/]+)$/) : null;
	const known = lookup ? OPENALEX_ENTITY_SEARCH[lookup[1]!] : undefined;
	if (lookup && known) {
		return new Error(`O OpenAlex não encontrou ${known[0]} "${decodeURIComponent(lookup[2]!)}". Informe um ID do OpenAlex ou um DOI. Para pesquisar por nome ou título, use ${known[1]}.`);
	}
	const hint = !usingApiKey && [401, 403, 429].includes(status) ? ` ${OPENALEX_API_KEY_HINT}` : "";
	return new ScienceDatabaseRequestError(`Falha na solicitação ao OpenAlex: ${status} ${statusText}. ${snippet}${hint}`, status);
}

function scrubOpenAlexText(text: string, url: URL): string {
	const key = url.searchParams.get("api_key");
	if (!key || key.length < 6) return text;
	let out = text;
	for (const form of [key, encodeURIComponent(key), encodeURIComponent(encodeURIComponent(key))]) out = out.split(form).join("[redacted]");
	return out;
}

async function fetchJson(url: URL, allowRetry = true): Promise<FetchResult> {
	const key = openAlexApiKey();
	if (key) url.searchParams.set("api_key", key);
	const auth = key
		? { credentialStatus: "OPENALEX_API_KEY configurada", usingApiKey: true }
		: { credentialStatus: `OPENALEX_API_KEY ausente. ${OPENALEX_API_KEY_HINT}`, usingApiKey: false };
	const clean = new URL(url.toString());
	if (clean.searchParams.has("api_key")) clean.searchParams.set("api_key", "[redacted]");
	const requestOnce = () =>
		withTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
			const res = await fetch(url, { headers: { accept: "application/json", "user-agent": SCIENCE_DB_USER_AGENT }, signal });
			if (res.ok) return { ok: true as const, payload: await res.json() };
			return { ok: false as const, status: res.status, statusText: res.statusText, retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")), body: (await res.text()).slice(0, 4096) };
		});
	const run = () => (url.searchParams.has("search.semantic") ? semanticPacer(SEMANTIC_MIN_GAP_MS, requestOnce) : requestOnce());
	let res = await run();
	if (allowRetry && !res.ok && res.status === 429 && res.retryAfterMs !== undefined && res.retryAfterMs <= MAX_RETRY_WAIT_MS) {
		await sleep(res.retryAfterMs + Math.random() * 500);
		res = await run();
	}
	if (!res.ok) throw openAlexRequestFailure(res.status, res.statusText, scrubOpenAlexText(res.body, url).slice(0, 240), auth.usingApiKey, url);
	return { ...auth, endpoint: clean.toString(), payload: res.payload };
}

function reconstructAbstract(index: unknown): string | undefined {
	const positions: Array<{ p: number; w: string }> = [];
	for (const [w, raw] of Object.entries(recordValue(index))) {
		for (const pos of arrayValue(raw)) {
			const p = numberValue(pos);
			if (p !== undefined) positions.push({ p, w });
		}
	}
	return positions.length ? positions.sort((a, b) => a.p - b.p).map((i) => i.w).join(" ") : undefined;
}

function workLicense(work: Record<string, unknown>): string | undefined {
	for (const key of ["primary_location", "best_oa_location"]) {
		const raw = stringValue(recordValue(work[key]).license);
		if (raw) return raw.split("/").pop()?.toLowerCase() || raw.toLowerCase();
	}
	return undefined;
}

function toSnakeKeys(value: unknown, overrides: Record<string, string> = {}): unknown {
	if (Array.isArray(value)) return value.map((item) => toSnakeKeys(item, overrides));
	if (!value || typeof value !== "object") return value;
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
		const mapped = overrides[key] ?? key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
		out[mapped] = toSnakeKeys(val, overrides);
	}
	return out;
}

const SNAKE_WORK_OVERRIDES = { isOpenAccess: "is_oa", status: "oa_status", url: "url" };

function normalizeWork(work: Record<string, unknown>, includeAbstract: boolean, snake = false): Record<string, unknown> {
	const id = shortOpenAlexId(work.id);
	const ids = recordValue(work.ids);
	const source = recordValue(recordValue(work.primary_location).source);
	const oa = recordValue(work.open_access);
	const license = workLicense(work);
	const abstract = includeAbstract && license && OPEN_ABSTRACT_LICENSES.has(license) ? reconstructAbstract(work.abstract_inverted_index) : undefined;
	const normalized: Record<string, unknown> = {
		openalexId: id,
		url: id ? `https://openalex.org/${id}` : stringValue(work.id),
		doi: doiValue(work.doi ?? ids.doi),
		pmid: shortOpenAlexId(ids.pmid),
		pmcid: shortOpenAlexId(ids.pmcid),
		title: stringValue(work.title) ?? stringValue(work.display_name),
		publicationYear: numberValue(work.publication_year),
		publicationDate: stringValue(work.publication_date),
		type: stringValue(work.type),
		language: stringValue(work.language),
		isRetracted: work.is_retracted === true,
		authors: arrayValue(work.authorships).slice(0, 12).map((item) => {
			const a = recordValue(item);
			const author = recordValue(a.author);
			return { authorId: shortOpenAlexId(author.id), name: stringValue(author.display_name), orcid: stringValue(author.orcid), position: stringValue(a.author_position), isCorresponding: a.is_corresponding === true, institutions: displayNames(a.institutions, 6) };
		}),
		source: source.id || source.display_name ? { sourceId: shortOpenAlexId(source.id), displayName: stringValue(source.display_name), issnL: stringValue(source.issn_l), type: stringValue(source.type) } : undefined,
		biblio: recordValue(work.biblio),
		citedByCount: numberValue(work.cited_by_count),
		fwci: numberValue(work.fwci),
		referencedWorksCount: numberValue(work.referenced_works_count),
		openAccess: { isOpenAccess: oa.is_oa === true, status: stringValue(oa.oa_status), url: stringValue(oa.oa_url) },
		bestOaPdfUrl: stringValue(recordValue(work.best_oa_location).pdf_url),
		primaryTopic: stringValue(recordValue(work.primary_topic).display_name),
		keywords: displayNames(work.keywords, 8),
		abstract,
		abstractLicense: license,
		abstractPolicy: includeAbstract && !abstract ? "O resumo só é exibido quando o OpenAlex disponibiliza uma licença aberta declarada e um índice invertido." : undefined,
	};
	if (!snake) return normalized;
	const snaked = toSnakeKeys(normalized, SNAKE_WORK_OVERRIDES) as Record<string, unknown>;
	snaked.open_access = { is_oa: oa.is_oa === true, oa_status: stringValue(oa.oa_status), oa_url: stringValue(oa.oa_url) };
	return snaked;
}

function normalizeAuthor(author: Record<string, unknown>, snake = false): Record<string, unknown> {
	const id = shortOpenAlexId(author.id);
	const stats = recordValue(author.summary_stats);
	const out = {
		authorId: id,
		url: id ? `https://openalex.org/${id}` : stringValue(author.id),
		name: stringValue(author.display_name),
		orcid: stringValue(author.orcid),
		worksCount: numberValue(author.works_count),
		citedByCount: numberValue(author.cited_by_count),
		hIndex: numberValue(stats.h_index),
		i10Index: numberValue(stats.i10_index),
		lastKnownInstitutions: displayNames(author.last_known_institutions, 6),
		topics: displayNames(author.topics, 8),
	};
	return snake ? (toSnakeKeys(out, { topics: "top_topics" }) as Record<string, unknown>) : out;
}

function normalizeSource(source: Record<string, unknown>, snake = false): Record<string, unknown> {
	const id = shortOpenAlexId(source.id);
	const stats = recordValue(source.summary_stats);
	const out = {
		sourceId: id,
		url: id ? `https://openalex.org/${id}` : stringValue(source.id),
		displayName: stringValue(source.display_name),
		issnL: stringValue(source.issn_l),
		issn: arrayValue(source.issn).map(String).filter(Boolean),
		type: stringValue(source.type),
		worksCount: numberValue(source.works_count),
		citedByCount: numberValue(source.cited_by_count),
		hIndex: numberValue(stats.h_index),
		i10Index: numberValue(stats.i10_index),
		isOa: source.is_oa === true,
		homepageUrl: stringValue(source.homepage_url),
	};
	return snake ? { ...(toSnakeKeys(out) as Record<string, unknown>), counts_by_year: arrayValue(source.counts_by_year).slice(0, 12) } : out;
}

function sortParam(value: string | undefined, hasSearch: boolean): string | undefined {
	if (value === "cited_by_count") return "cited_by_count:desc";
	if (value === "publication_date" || value === "pub_date") return "publication_date:desc";
	return value === "relevance" && hasSearch ? "relevance_score:desc" : undefined;
}

function normalizeWorkId(value: string): string {
	const clean = value.trim();
	const oa = clean.match(/^https?:\/\/openalex\.org\/(W\d+)$/i);
	if (oa?.[1]) return oa[1].toUpperCase();
	const parsedDoi = parseDoiQuery(clean);
	if (parsedDoi) return `doi:${parsedDoi}`;
	return /^W\d+$/i.test(clean) ? clean.toUpperCase() : clean;
}

function normalizeEntityId(value: string, prefix: "A" | "S"): string {
	const clean = value.trim();
	const oa = clean.match(new RegExp(`^https?://openalex\\.org/(${prefix}\\d+)$`, "i"));
	if (oa?.[1]) return oa[1].toUpperCase();
	if (new RegExp(`^${prefix}\\d+$`, "i").test(clean)) return clean.toUpperCase();
	return prefix === "S" && /^(?:issn:)?\d{4}-\d{3}[\dXx]$/.test(clean) ? clean.replace(/^issn:/i, "").toUpperCase() : clean;
}

const withMeta = (payload: Record<string, unknown>, mode: string, query: string, endpoints: string[], credentialStatus: string): Record<string, unknown> => ({
	schema: SCIENCE_DB_SCHEMA, source: "openalex", query, mode, credentialStatus, provenance: { docs: OPENALEX_DOCS, endpoints }, ...payload,
});

function buildWorkFilters(flags: Record<string, string>, exact: boolean): string[] {
	const filters: string[] = [];
	if (flags.year_from && flags.year_to) filters.push(`publication_year:${flags.year_from}-${flags.year_to}`);
	else if (flags.year_from) filters.push(`publication_year:>${Number(flags.year_from) - 1}`);
	else if (flags.year_to) filters.push(`publication_year:<${Number(flags.year_to) + 1}`);
	const type = exact ? flags.work_type : flags.type;
	if (type) filters.push(`type:${type}`);
	if (booleanValue(exact ? flags.open_access_only : (flags.oa ?? flags.open_access)) === true) filters.push("open_access.is_oa:true");
	const venue = exact ? flags.venue : flags.source;
	if (venue) filters.push(`primary_location.source.id:${normalizeEntityId(venue, "S")}`);
	return filters;
}

export class OpenAlexDoiNotFoundError extends Error {
	constructor(readonly doi: string) {
		super(`O OpenAlex não encontrou nenhuma obra com o DOI ${doi}.`);
	}
}

async function resolveDoiWork(doiWorkId: string): Promise<ResolvedWork> {
	const doi = doiWorkId.replace(/^doi:/i, "");
	const result = await fetchJson(endpointPath("/works", { filter: `doi:${doi}`, sort: "cited_by_count:desc", "per-page": "20" }));
	const rows = arrayValue(recordValue(result.payload).results).map(recordValue).sort((a, b) => (numberValue(b.cited_by_count) ?? 0) - (numberValue(a.cited_by_count) ?? 0));
	if (!rows.length) throw new OpenAlexDoiNotFoundError(doi);
	const claimants = rows.map((w) => ({ openalexId: shortOpenAlexId(w.id), title: stringValue(w.title) ?? stringValue(w.display_name), publicationYear: numberValue(w.publication_year), citedByCount: numberValue(w.cited_by_count), isRetracted: w.is_retracted === true }));
	const workId = shortOpenAlexId(rows[0]?.id) ?? doiWorkId;
	return {
		claimants,
		credentialStatus: result.credentialStatus,
		endpoints: [result.endpoint],
		payload: rows[0] ?? {},
		resolutionNote: claimants.length > 1 ? `O OpenAlex associa ${claimants.length} obras ao doi:${doi}. A obra selecionada foi a mais citada (${workId}).` : undefined,
		workId,
	};
}

async function fetchWorkById(workId: string, select?: string): Promise<ResolvedWork> {
	const id = normalizeWorkId(workId);
	if (/^doi:10\./i.test(id)) return resolveDoiWork(id);
	const result = await fetchJson(endpointPath(`/works/${encodeURIComponent(id)}`, { select }));
	const payload = recordValue(result.payload);
	return { credentialStatus: result.credentialStatus, endpoints: [result.endpoint], payload, workId: shortOpenAlexId(payload.id) ?? id };
}

async function fetchEntityList(
	path: string,
	params: Record<string, string | undefined>,
	mapRow: (row: Record<string, unknown>) => Record<string, unknown>,
	maxRows: number,
	allowRetry: boolean,
) {
	const result = await fetchJson(endpointPath(path, params), allowRetry);
	const payload = recordValue(result.payload);
	const rows = arrayValue(payload.results).slice(0, maxRows).map((item) => mapRow(recordValue(item)));
	return { ...result, rows, total: numberValue(recordValue(payload.meta).count) ?? rows.length };
}

async function hydrateReferences(resolved: ResolvedWork, limit: number, snake: boolean) {
	const referenceIds = arrayValue(resolved.payload.referenced_works).map(shortOpenAlexId).filter((id): id is string => Boolean(id));
	const selected = referenceIds.slice(0, limit);
	const endpoints = [...resolved.endpoints];
	let credentialStatus = resolved.credentialStatus;
	let rows: Record<string, unknown>[] = [];
	const idKey = snake ? "openalex_id" : "openalexId";
	if (selected.length) {
		const hydrated = await fetchJson(endpointPath("/works", { filter: `openalex:${selected.join("|")}`, "per-page": String(Math.min(selected.length, 200)) }));
		endpoints.push(hydrated.endpoint);
		credentialStatus = hydrated.credentialStatus;
		const order = new Map(selected.map((id, i) => [id, i]));
		rows = arrayValue(recordValue(hydrated.payload).results)
			.map((item) => normalizeWork(recordValue(item), false, snake))
			.sort((a, b) => (order.get(String(a[idKey])) ?? 999) - (order.get(String(b[idKey])) ?? 999));
	}
	const got = new Set(rows.map((r) => String(r[idKey])));
	return { credentialStatus, endpoints, notHydrated: selected.filter((id) => !got.has(id)), referenceIds, rows, selectedCount: selected.length };
}

const doiMeta = (resolved: ResolvedWork | undefined, snake: boolean) =>
	snake
		? { work_id: resolved?.workId, doi_claimants: resolved?.claimants && resolved.claimants.length > 1 ? resolved.claimants : undefined, doi_resolution_note: resolved?.resolutionNote }
		: { doiClaimants: resolved?.claimants && resolved.claimants.length > 1 ? resolved.claimants : undefined, doiResolutionNote: resolved?.resolutionNote };

async function searchExactOpenAlex(query: string, defaultLimit?: number): Promise<Record<string, unknown> | undefined> {
	const match = query.trim().match(/^(openalex_(?:search_works|get_work|citations|references|search_authors|get_author|venue_info))(?::|\s+)?(.*)$/i);
	if (!match?.[1]) return undefined;
	const name = match[1].toLowerCase();
	const rest = (match[2] ?? "").trim();
	const parsed = parseKeyValueQuery(rest);
	const exactLimit = (fallback: number) => safeLimit(numberValue(parsed.flags.max_records), defaultLimit ?? fallback, MAX_EXACT_RECORDS);
	const paged = (total: number, rows: Record<string, unknown>[]) => ({ api_total: total, n_records_returned: rows.length, records_truncated: total > rows.length, records: rows });

	if (name === "openalex_search_works") {
		const maxRecords = exactLimit(50);
		const filters = buildWorkFilters(parsed.flags, true);
		if (!parsed.text && !filters.length) throw new Error("openalex_search_works exige uma consulta ou um filtro por veículo de publicação, ano, tipo ou acesso aberto.");
		const res = await fetchEntityList(
			"/works",
			{ search: parsed.text || undefined, filter: filters.length ? filters.join(",") : undefined, sort: sortParam(parsed.flags.sort ?? "relevance", Boolean(parsed.text)), "per-page": String(Math.min(maxRecords, 200)) },
			(row) => normalizeWork(row, booleanValue(parsed.flags.include_abstracts) === true, true),
			maxRecords,
			false,
		);
		return withMeta({
			search: parsed.text,
			filters: { year_from: parsed.flags.year_from, year_to: parsed.flags.year_to, work_type: parsed.flags.work_type, open_access_only: booleanValue(parsed.flags.open_access_only) === true, venue: parsed.flags.venue },
			sort: parsed.flags.sort ?? "relevance",
			...paged(res.total, res.rows),
		}, name, query, [res.endpoint], res.credentialStatus);
	}
	if (name === "openalex_get_work") {
		const resolved = await fetchWorkById(rest);
		const record = {
			...normalizeWork(resolved.payload, true, true),
			abstract: reconstructAbstract(resolved.payload.abstract_inverted_index),
			referenced_works: arrayValue(resolved.payload.referenced_works).map(shortOpenAlexId).filter(Boolean),
			counts_by_year: arrayValue(resolved.payload.counts_by_year).slice(0, 12),
		};
		return withMeta({ ...doiMeta(resolved, true), ...record, results: [record] }, name, query, resolved.endpoints, resolved.credentialStatus);
	}
	if (name === "openalex_citations") {
		if (!parsed.text) throw new Error("openalex_citations exige o ID de uma obra no OpenAlex ou um DOI.");
		const resolved = await fetchWorkById(parsed.text);
		const maxRecords = exactLimit(50);
		const res = await fetchEntityList(
			"/works",
			{ filter: `cites:${resolved.workId}`, sort: sortParam(parsed.flags.sort ?? "cited_by_count", false), "per-page": String(Math.min(maxRecords, 200)) },
			(row) => normalizeWork(row, booleanValue(parsed.flags.include_abstracts) === true, true),
			maxRecords,
			false,
		);
		return withMeta({ ...doiMeta(resolved, true), ...paged(res.total, res.rows) }, name, query, [...resolved.endpoints, res.endpoint], res.credentialStatus);
	}
	if (name === "openalex_references") {
		if (!parsed.text) throw new Error("openalex_references exige o ID de uma obra no OpenAlex ou um DOI.");
		const resolved = await fetchWorkById(parsed.text);
		const h = await hydrateReferences(resolved, exactLimit(100), true);
		return withMeta({ ...doiMeta(resolved, true), n_references: h.referenceIds.length, n_records_returned: h.rows.length, records_truncated: h.referenceIds.length > h.selectedCount, references_not_hydrated: h.notHydrated, reference_ids: h.referenceIds, records: h.rows }, name, query, h.endpoints, h.credentialStatus);
	}
	if (name === "openalex_search_authors") {
		if (!parsed.text) throw new Error("openalex_search_authors exige um nome para pesquisa.");
		const maxRecords = exactLimit(25);
		const res = await fetchEntityList("/authors", { search: parsed.text, "per-page": String(Math.min(maxRecords, 200)) }, (row) => normalizeAuthor(row, true), maxRecords, false);
		return withMeta({ search: parsed.text, ...paged(res.total, res.rows) }, name, query, [res.endpoint], res.credentialStatus);
	}
	if (name === "openalex_get_author") {
		const id = normalizeEntityId(parsed.text, "A");
		if (!id) throw new Error("openalex_get_author exige o ID do autor ou um ORCID.");
		const worksSample = safeLimit(numberValue(parsed.flags.works_sample), 10, MAX_EXACT_RECORDS);
		const result = await fetchJson(endpointPath(`/authors/${encodeURIComponent(id)}`), false);
		const rawAuthor = recordValue(result.payload);
		const works = await fetchEntityList("/works", { filter: `author.id:${shortOpenAlexId(rawAuthor.id) ?? id}`, sort: "cited_by_count:desc", "per-page": String(Math.min(worksSample, 200)) }, (row) => normalizeWork(row, false, true), worksSample, false);
		const author = normalizeAuthor(rawAuthor, true);
		return withMeta({ ...author, counts_by_year: arrayValue(rawAuthor.counts_by_year).slice(0, 12), top_works_total: works.total, top_works: works.rows, results: [{ ...author, top_works: works.rows }] }, name, query, [result.endpoint, works.endpoint], works.credentialStatus);
	}
	if (!parsed.text) throw new Error("openalex_venue_info exige o ID da fonte, o ISSN ou o nome do veículo de publicação.");
	if (/^S\d+$/i.test(parsed.text) || /^https?:\/\/openalex\.org\/S\d+$/i.test(parsed.text) || /^(?:issn:)?\d{4}-\d{3}[\dXx]$/.test(parsed.text)) {
		const result = await fetchJson(endpointPath(`/sources/${encodeURIComponent(normalizeEntityId(parsed.text, "S"))}`), false);
		const row = normalizeSource(recordValue(result.payload), true);
		return withMeta({ ...row, n_records_returned: 1, records: [row] }, name, query, [result.endpoint], result.credentialStatus);
	}
	const maxRecords = exactLimit(10);
	const res = await fetchEntityList("/sources", { search: parsed.text, "per-page": String(Math.min(maxRecords, 200)) }, (row) => normalizeSource(row, true), maxRecords, false);
	return withMeta({ search: parsed.text, ...paged(res.total, res.rows) }, name, query, [res.endpoint], res.credentialStatus);
}

export async function searchOpenAlex(params: SearchParams): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query);
	const limit = safeLimit(params.limit);
	const exact = await searchExactOpenAlex(query, limit);
	if (exact) return exact;

	if (/^rate-limit$/i.test(query)) {
		if (!openAlexApiKey()) {
			return withMeta({ error: "openalex_key_required", message: `Defina OPENALEX_API_KEY para consultar os limites de solicitações e o uso do OpenAlex. ${OPENALEX_API_KEY_HINT}`, totalCount: 0, returned: 0, results: [], anonymousBudgetWarning: "O diagnóstico dos limites de solicitações do OpenAlex exige OPENALEX_API_KEY." }, "rate-limit", query, [], `OPENALEX_API_KEY ausente. ${OPENALEX_API_KEY_HINT}`);
		}
		const result = await fetchJson(endpointPath("/rate-limit"));
		return withMeta({ totalCount: 1, returned: 1, results: [recordValue(result.payload)] }, "rate-limit", query, [result.endpoint], result.credentialStatus);
	}
	if (/^(?:authors|author-search)(?::|\s+)/i.test(query)) {
		const res = await fetchEntityList("/authors", { search: stripModePrefix(query, /^(?:authors|author-search)(?::|\s+)/i), "per-page": String(limit) }, (row) => normalizeAuthor(row), limit, true);
		return withMeta({ totalCount: res.total, returned: res.rows.length, results: res.rows }, "author-search", query, [res.endpoint], res.credentialStatus);
	}
	if (/^author(?::|\s+)/i.test(query)) {
		const id = normalizeEntityId(stripModePrefix(query, /^author(?::|\s+)/i), "A");
		const res = await fetchJson(endpointPath(`/authors/${encodeURIComponent(id)}`));
		return withMeta({ authorId: id, totalCount: 1, returned: 1, results: [normalizeAuthor(recordValue(res.payload))] }, "author-detail", query, [res.endpoint], res.credentialStatus);
	}
	if (/^(?:sources|venues?)(?::|\s+)/i.test(query)) {
		const res = await fetchEntityList("/sources", { search: stripModePrefix(query, /^(?:sources|venues?)(?::|\s+)/i), "per-page": String(limit) }, (row) => normalizeSource(row), limit, true);
		return withMeta({ totalCount: res.total, returned: res.rows.length, results: res.rows }, "source-search", query, [res.endpoint], res.credentialStatus);
	}
	if (/^source(?::|\s+)/i.test(query)) {
		const id = normalizeEntityId(stripModePrefix(query, /^source(?::|\s+)/i), "S");
		const res = await fetchJson(endpointPath(`/sources/${encodeURIComponent(id)}`));
		return withMeta({ sourceId: id, totalCount: 1, returned: 1, results: [normalizeSource(recordValue(res.payload))] }, "source-detail", query, [res.endpoint], res.credentialStatus);
	}
	if (/^citations?(?::|\s+)/i.test(query)) {
		const inputId = normalizeWorkId(stripModePrefix(query, /^citations?(?::|\s+)/i));
		const resolved = /^doi:10\./i.test(inputId) ? await resolveDoiWork(inputId) : undefined;
		const workId = resolved?.workId ?? inputId;
		const res = await fetchEntityList("/works", { filter: `cites:${workId}`, sort: "cited_by_count:desc", "per-page": String(limit) }, (row) => normalizeWork(row, false), limit, true);
		return withMeta({ workId, ...doiMeta(resolved, false), totalCount: res.total, returned: res.rows.length, recordsTruncated: res.total > res.rows.length, results: res.rows }, "citations", query, [...(resolved?.endpoints ?? []), res.endpoint], res.credentialStatus);
	}
	if (/^references?(?::|\s+)/i.test(query)) {
		const resolved = await fetchWorkById(stripModePrefix(query, /^references?(?::|\s+)/i), "id,referenced_works");
		const h = await hydrateReferences(resolved, limit, false);
		return withMeta({ workId: resolved.workId, ...doiMeta(resolved, false), referenceIds: h.referenceIds, referencesNotHydrated: h.notHydrated, totalCount: h.referenceIds.length, returned: h.rows.length, recordsTruncated: h.referenceIds.length > h.selectedCount, results: h.rows }, "references", query, h.endpoints, h.credentialStatus);
	}
	const detailMatch = /^(?:work|detail)(?::|\s+)(.+)$/i.exec(query);
	const detailCandidate = normalizeWorkId(detailMatch?.[1] ?? query);
	if (/^(?:W\d+|doi:10\..+|10\..+\/.+)$/i.test(detailCandidate)) {
		const resolved = await fetchWorkById(detailCandidate);
		return withMeta({
			workId: resolved.workId,
			...doiMeta(resolved, false),
			totalCount: 1,
			returned: 1,
			results: [{ ...normalizeWork(resolved.payload, true), referencedWorks: arrayValue(resolved.payload.referenced_works).map(shortOpenAlexId).filter(Boolean), countsByYear: arrayValue(resolved.payload.counts_by_year).slice(0, 12) }],
		}, "work-detail", query, resolved.endpoints, resolved.credentialStatus);
	}
	const semantic = /^semantic(?::|\s+)/i.test(query);
	const parsed = parseKeyValueQuery(stripModePrefix(query, semantic ? /^semantic(?::|\s+)/i : /^search(?::|\s+)/i));
	const filters = buildWorkFilters(parsed.flags, false);
	if (semantic && !parsed.text) throw new Error("Informe o texto da consulta para a busca semântica do OpenAlex.");
	if (!parsed.text && !filters.length) throw new Error("Informe um texto ou filtros para buscar obras no OpenAlex.");
	const res = await fetchEntityList(
		"/works",
		{ [semantic ? "search.semantic" : "search"]: parsed.text || undefined, filter: filters.length ? filters.join(",") : undefined, sort: semantic ? undefined : sortParam(parsed.flags.sort ?? "relevance", Boolean(parsed.text)), "per-page": String(limit) },
		(row) => normalizeWork(row, booleanValue(parsed.flags.abstracts) === true),
		limit,
		true,
	);
	return withMeta({
		search: parsed.text,
		filters,
		sort: semantic ? "semantic" : parsed.flags.sort ?? "relevance",
		totalCount: res.total,
		returned: res.rows.length,
		recordsTruncated: res.total > res.rows.length,
		anonymousBudgetWarning: openAlexApiKey() ? undefined : OPENALEX_API_KEY_HINT,
		results: res.rows,
	}, semantic ? "work-semantic-search" : "work-search", query, [res.endpoint], res.credentialStatus);
}
