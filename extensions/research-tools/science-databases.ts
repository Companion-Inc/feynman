import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { createRequestPacer } from "./request-pacer.js";
import { ArxivTopicQueryError, ArxivUnavailableError, searchArxiv } from "./science-database-arxiv.js";
import { isEuropePmcFullTextQuery, searchEuropePmcFullText } from "./science-database-europepmc-fulltext.js";
import { searchOpenAlex } from "./science-database-openalex.js";
import { searchPreprints } from "./science-database-preprints.js";
import { searchPubMed } from "./science-database-pubmed.js";
import {
	arrayValue, cleanQuery, DEFAULT_LIMIT, doiUrl, formatText, MAX_LIMIT, numberValue,
	parseRetryAfterMs, recordValue, REQUEST_TIMEOUT_MS, safeLimit, SCIENCE_DB_SCHEMA, sleep, stringValue, withTimeout,
} from "./science-database-utils.js";

type ScienceDatabaseSource = "arxiv" | "biorxiv" | "crossref" | "europepmc" | "medrxiv" | "openalex" | "pubmed" | "semanticscholar";
type ScienceDatabaseSearchParams = { limit?: number; query: string; sort?: "pub_date" | "relevance"; source: ScienceDatabaseSource };

const CROSSREF_BASE = "https://api.crossref.org";
const EUROPE_PMC_SEARCH_URL = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const SEMANTIC_SCHOLAR_BASE = "https://api.semanticscholar.org/graph/v1";
const SEMANTIC_SCHOLAR_FIELDS = "title,year,authors,venue,citationCount,externalIds,openAccessPdf,abstract";
const SEMANTIC_SCHOLAR_KEY_URL = "https://www.semanticscholar.org/product/api#api-key-form";
const SCIENCE_DATABASE_SOURCE_IDS = ["arxiv", "biorxiv", "crossref", "europepmc", "medrxiv", "openalex", "pubmed", "semanticscholar"] as const;
const OPENALEX_LOOKUP_QUERY = /^(?:openalex_\w+|rate-limit|authors?|author-search|sources?|venues?|citations?|references?|work|detail)(?::|\s|$)|^(?:W\d+|doi:\s*10\.|10\.\S+\/)/i;

class ScienceDatabaseRequestError extends Error {
	constructor(message: string, readonly status: number, readonly retryAfterMs?: number) {
		super(message);
	}
}

async function fetchJson(url: URL, headers: Record<string, string> = {}): Promise<unknown> {
	return withTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
		const res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal });
		if (!res.ok) throw new ScienceDatabaseRequestError(`${url.hostname} request failed: ${res.status} ${res.statusText}`, res.status, parseRetryAfterMs(res.headers.get("retry-after")));
		return res.json();
	});
}

function firstString(value: unknown): string | undefined {
	if (typeof value === "string") return stringValue(value);
	if (Array.isArray(value)) for (const item of value) { const text = firstString(item); if (text) return text; }
	return undefined;
}

const dateParts = (value: unknown) => {
	const parts = arrayValue(recordValue(value)["date-parts"])[0];
	return Array.isArray(parts) ? parts.map((p) => String(p).padStart(2, "0")).join("-") : undefined;
};

const crossrefPacer = createRequestPacer();
export const withCrossrefPacing = <T>(polite: boolean, run: () => Promise<T>): Promise<T> => crossrefPacer(polite ? 400 : 1200, run);

const CROSSREF_DOI_QUERY = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i;

// Accepts a DOI as it gets copied from links and prose: percent-encoded in a doi.org URL, or ending a sentence.
function crossrefLookupDoi(query: string): string | undefined {
	const doi = CROSSREF_DOI_QUERY.exec(/^https?:/i.test(query) ? query.replace(/%[0-9a-f]{2}/gi, (code) => String.fromCharCode(parseInt(code.slice(1), 16))) : query)?.[1];
	return doi?.replace(/[.,;]+$/, "");
}

type CrossrefNotice = { type: string; doi?: string; date?: string; sources: string[] };

// Crossref lists one notice once per reporting source (publisher, Retraction Watch).
function crossrefNotices(value: unknown): CrossrefNotice[] {
	const notices = new Map<string, CrossrefNotice>();
	for (const item of arrayValue(value)) {
		const entry = recordValue(item);
		const type = stringValue(entry.type);
		if (!type) continue;
		const doi = stringValue(entry.DOI);
		const key = `${type}|${doi?.toLowerCase() ?? ""}`;
		const notice = notices.get(key) ?? { type, doi, sources: [] };
		notice.date ??= dateParts(entry.updated);
		const source = stringValue(entry.source);
		if (source && !notice.sources.includes(source)) notice.sources.push(source);
		notices.set(key, notice);
	}
	return [...notices.values()];
}

function crossrefRecord(item: unknown): Record<string, unknown> {
	const r = recordValue(item);
	const doi = stringValue(r.DOI);
	const updatedBy = crossrefNotices(r["updated-by"]);
	const updateTo = crossrefNotices(r["update-to"]);
	return {
		doi, title: firstString(r.title), container: firstString(r["container-title"]), type: stringValue(r.type),
		publicationDate: dateParts(r["published-print"]) ?? dateParts(r["published-online"]) ?? dateParts(r.issued),
		authors: arrayValue(r.author).map((a) => [stringValue(recordValue(a).given), stringValue(recordValue(a).family)].filter(Boolean).join(" ") || stringValue(recordValue(a).name)).filter((n): n is string => Boolean(n)).slice(0, 8),
		citationCount: numberValue(r["is-referenced-by-count"]), url: stringValue(r.URL) ?? doiUrl(doi), ...(doiUrl(doi) ? { doiUrl: doiUrl(doi) } : {}),
		...(updatedBy.some((notice) => notice.type === "retraction") ? { isRetracted: true } : {}),
		...(updatedBy.length ? { updatedBy } : {}),
		...(updateTo.length ? { updateTo } : {}),
	};
}

async function searchCrossref(params: ScienceDatabaseSearchParams): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query);
	const mailto = process.env.CROSSREF_MAILTO?.trim() || process.env.NCBI_EMAIL?.trim();
	// Crossref's text search does not match DOIs, so a DOI goes to the record route.
	const lookupDoi = crossrefLookupDoi(query);
	const url = new URL(`${CROSSREF_BASE}/works${lookupDoi ? `/${encodeURIComponent(lookupDoi)}` : ""}`);
	url.search = new URLSearchParams({
		...(lookupDoi ? {} : {
			query, rows: String(safeLimit(params.limit)),
			select: "DOI,title,published-print,published-online,issued,container-title,author,is-referenced-by-count,URL,type,update-to,updated-by",
		}),
		...(mailto ? { mailto } : {}),
	}).toString();
	const provenance = { docs: "https://www.crossref.org/documentation/retrieve-metadata/rest-api/", endpoints: [url.toString()] };
	const request = () => withCrossrefPacing(Boolean(mailto), () => fetchJson(url));
	let payload: Record<string, unknown>;
	try {
		try { payload = recordValue(await request()); } catch (error) {
			if (!(error instanceof ScienceDatabaseRequestError) || error.status !== 429) throw error;
			await sleep(Math.min(error.retryAfterMs ?? 1500, 5000));
			payload = recordValue(await request());
		}
	} catch (error) {
		if (lookupDoi && error instanceof ScienceDatabaseRequestError && error.status === 404) {
			return {
				schema: SCIENCE_DB_SCHEMA, source: "crossref", query, totalCount: 0, returned: 0, results: [], provenance,
				note: `Crossref has no record for DOI ${lookupDoi}. Some DOIs, including arXiv's, are registered elsewhere; try source arxiv or openalex.`,
			};
		}
		if (!(error instanceof ScienceDatabaseRequestError) || error.status !== 429) throw error;
		throw new Error(mailto
			? "Crossref rate-limited this request (HTTP 429). Wait a few seconds and retry, or look the DOI up with source openalex."
			: "Crossref's public pool rate-limited this request (HTTP 429). Set CROSSREF_MAILTO to your email for Crossref's faster polite pool, wait and retry, or look the DOI up with source openalex.");
	}
	const message = recordValue(payload.message);
	const results = (lookupDoi ? [message] : arrayValue(message.items)).map(crossrefRecord);
	return { schema: SCIENCE_DB_SCHEMA, source: "crossref", query, totalCount: lookupDoi ? results.length : numberValue(message["total-results"]) ?? results.length, returned: results.length, results, provenance };
}

async function searchEuropePmc(params: ScienceDatabaseSearchParams): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query);
	const limit = safeLimit(params.limit);
	if (isEuropePmcFullTextQuery(query)) return searchEuropePmcFullText({ limit, query });
	const url = new URL(EUROPE_PMC_SEARCH_URL);
	url.search = new URLSearchParams({ query, resultType: "lite", cursorMark: "*", pageSize: String(limit), format: "json" }).toString();
	const payload = recordValue(await fetchJson(url));
	const results = arrayValue(recordValue(payload.resultList).result).flatMap((item) => {
		const r = recordValue(item);
		const id = stringValue(r.id);
		const source = stringValue(r.source);
		if (!id || !source) return [];
		const doi = stringValue(r.doi);
		return [{
			id, source, pmid: stringValue(r.pmid), pmcid: stringValue(r.pmcid), doi, title: stringValue(r.title),
			authors: stringValue(r.authorString), journal: stringValue(r.journalTitle), publicationYear: numberValue(r.pubYear),
			publicationType: stringValue(r.pubType), citedByCount: numberValue(r.citedByCount), isOpenAccess: r.isOpenAccess === "Y",
			inPmc: r.inPMC === "Y", hasReferences: r.hasReferences === "Y", hasTextMinedTerms: r.hasTextMinedTerms === "Y",
			url: `https://europepmc.org/article/${encodeURIComponent(source)}/${encodeURIComponent(id)}`, ...(doiUrl(doi) ? { doiUrl: doiUrl(doi) } : {}),
		}];
	});
	return { schema: SCIENCE_DB_SCHEMA, source: "europepmc", query, totalCount: numberValue(payload.hitCount) ?? results.length, returned: results.length, hasMore: Boolean(stringValue(payload.nextCursorMark)), results, provenance: { docs: "https://europepmc.org/RestfulWebService", endpoints: [url.toString()] } };
}

async function fetchSemanticScholar(url: URL): Promise<unknown> {
	const apiKey = process.env.SEMANTIC_SCHOLAR_API_KEY?.trim();
	const maxAttempts = apiKey ? 6 : 2;
	for (let attempt = 1; ; attempt += 1) {
		try {
			return await fetchJson(url, apiKey ? { "x-api-key": apiKey } : {});
		} catch (error) {
			if (apiKey && error instanceof ScienceDatabaseRequestError && error.status === 403) {
				throw new ScienceDatabaseRequestError("Semantic Scholar rejected SEMANTIC_SCHOLAR_API_KEY (HTTP 403). Check the key, or unset it to use the shared pool; search with source openalex meanwhile.", 403);
			}
			if (!(error instanceof ScienceDatabaseRequestError) || error.status !== 429) throw error;
			if (attempt >= maxAttempts) {
				throw new ScienceDatabaseRequestError(apiKey
					? `Semantic Scholar rate-limited this API key (HTTP 429) after ${maxAttempts} attempts. Wait and retry, or search with source openalex.`
					: `Semantic Scholar's shared anonymous pool is rate-limited (HTTP 429) after one retry. Set SEMANTIC_SCHOLAR_API_KEY (free key: ${SEMANTIC_SCHOLAR_KEY_URL}) or search with source openalex.`, 429);
			}
			await sleep(Math.min(error.retryAfterMs ?? 1_000 * 2 ** (attempt - 1), 15_000));
		}
	}
}

export function parseSemanticScholarQuery(raw: string): { query: string; year?: string } {
	let from = "", to = "";
	const query = raw
		.replace(/^\s*semantic:\s*/i, "")
		.replace(/\byear_(from|to)=(\d{4})\b/gi, (_m, kind: string, year: string) => { if (kind.toLowerCase() === "from") from = year; else to = year; return " "; })
		.replace(/\s+/g, " ")
		.trim();
	return from || to ? { query, year: `${from}-${to}` } : { query };
}

function semanticScholarRecord(item: unknown): Record<string, unknown>[] {
	const r = recordValue(item);
	const paperId = stringValue(r.paperId);
	if (!paperId) return [];
	const ext = recordValue(r.externalIds);
	const doi = stringValue(ext.DOI);
	const rawAbstract = stringValue(r.abstract);
	return [{
		paperId, title: stringValue(r.title), year: numberValue(r.year),
		authors: arrayValue(r.authors).map((a) => stringValue(recordValue(a).name)).filter(Boolean).slice(0, 8),
		venue: stringValue(r.venue), citationCount: numberValue(r.citationCount), doi,
		arxivId: stringValue(ext.ArXiv), pmid: stringValue(ext.PubMed), openAccessPdf: stringValue(recordValue(r.openAccessPdf).url),
		abstract: rawAbstract && rawAbstract.length > 600 ? `${rawAbstract.slice(0, 600).trimEnd()}…` : rawAbstract,
		url: `https://www.semanticscholar.org/paper/${paperId}`, ...(doiUrl(doi) ? { doiUrl: doiUrl(doi) } : {}),
	}];
}

async function searchSemanticScholar(params: ScienceDatabaseSearchParams): Promise<Record<string, unknown>> {
	const { query, year } = parseSemanticScholarQuery(cleanQuery(params.query));
	const limit = safeLimit(params.limit);
	const makeUrl = (s: string) => {
		const rel = s === "relevance";
		const url = new URL(`${SEMANTIC_SCHOLAR_BASE}/paper/search${rel ? "" : "/bulk"}`);
		url.search = new URLSearchParams({ query, fields: SEMANTIC_SCHOLAR_FIELDS, ...(year ? { year } : {}), ...(rel ? { limit: String(limit) } : { sort: s }) }).toString();
		return url;
	};
	let sort = params.sort === "relevance" ? "relevance" : params.sort === "pub_date" ? "publicationDate:desc" : "citationCount:desc";
	const endpoints = [makeUrl(sort)];
	let note: string | undefined;
	let payload: Record<string, unknown>;
	try {
		payload = recordValue(await fetchSemanticScholar(endpoints[0]!));
	} catch (error) {
		if (sort !== "relevance" || process.env.SEMANTIC_SCHOLAR_API_KEY?.trim() || !(error instanceof ScienceDatabaseRequestError) || error.status !== 429) throw error;
		sort = "citationCount:desc";
		endpoints.push(makeUrl(sort));
		note = `Relevance search was rate-limited (HTTP 429) on Semantic Scholar's shared anonymous pool, so these are citation-sorted bulk results. A free SEMANTIC_SCHOLAR_API_KEY avoids this: ${SEMANTIC_SCHOLAR_KEY_URL}`;
		payload = recordValue(await fetchSemanticScholar(endpoints[1]!));
	}
	const results = arrayValue(payload.data).slice(0, limit).flatMap(semanticScholarRecord);
	return {
		schema: SCIENCE_DB_SCHEMA, source: "semanticscholar", query, ...(year ? { year } : {}), sort, ...(note ? { note } : {}),
		totalCount: numberValue(payload.total) ?? results.length, returned: results.length, results,
		provenance: { docs: "https://api.semanticscholar.org/api-docs/graph", license: "https://www.semanticscholar.org/product/api/license", endpoints: endpoints.map((e) => e.toString()) },
	};
}

const isTimeout = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";
const isIndexUnavailable = (error: unknown): boolean =>
	isTimeout(error) ||
	(error instanceof ScienceDatabaseRequestError && (error.status === 429 || error.status >= 500)) ||
	(error instanceof Error && /^OpenAlex request failed: (?:429|5\d\d)\b/.test(error.message));

async function withIndexFallback(
	run: () => Promise<Record<string, unknown>>,
	fallback: (() => Promise<Record<string, unknown>>) | undefined,
	describe: (reason: string) => string,
): Promise<Record<string, unknown>> {
	try { return await run(); } catch (error) {
		if (!fallback || !isIndexUnavailable(error)) throw error;
		try { return { fallbackNote: describe(error instanceof Error ? error.message : String(error)), ...(await fallback()) }; } catch { throw error; }
	}
}

async function lookupArxivIdsViaFallback(ids: string[], source: "semanticscholar" | "openalex"): Promise<Record<string, unknown>> {
	const endpoints: string[] = [], results: Record<string, unknown>[] = [], notFound: string[] = [];
	for (const id of ids.slice(0, 10)) {
		const bare = id.replace(/v\d+$/, "");
		if (source === "semanticscholar") {
			const url = new URL(`${SEMANTIC_SCHOLAR_BASE}/paper/ARXIV:${bare}`);
			url.searchParams.set("fields", SEMANTIC_SCHOLAR_FIELDS);
			endpoints.push(url.toString());
			try { results.push(...semanticScholarRecord(await fetchSemanticScholar(url))); } catch (e) {
				if (!(e instanceof ScienceDatabaseRequestError) || e.status !== 404) throw e;
				notFound.push(id);
			}
		} else {
			try {
				const lookup = await searchOpenAlex({ limit: 1, query: `doi:10.48550/arXiv.${bare}`, source: "openalex" });
				endpoints.push(...arrayValue(recordValue(lookup.provenance).endpoints).filter((e): e is string => typeof e === "string"));
				results.push(...arrayValue(lookup.results).map(recordValue));
			} catch (e) {
				if (e instanceof Error && /^OpenAlex has no work for doi:/i.test(e.message)) notFound.push(id);
				else throw e;
			}
		}
	}
	return { schema: SCIENCE_DB_SCHEMA, source, query: ids.join(","), not_found: notFound, results, provenance: { endpoints } };
}

async function searchArxivWithFallback(params: ScienceDatabaseSearchParams, allowOpenAlexFallback = true): Promise<Record<string, unknown>> {
	try { return await searchArxiv(params); } catch (error) {
		if (error instanceof ArxivTopicQueryError) {
			return { fallbackNote: "The arxiv source only looks up papers by ID, so this topic was searched with OpenAlex semantic search instead.", ...(await searchOpenAlex({ limit: params.limit, query: `semantic: ${error.topic}`, source: "openalex" })) };
		}
		if (error instanceof ArxivUnavailableError) {
			try { return { fallbackNote: `arXiv was unavailable (${error.message}); these records are from Semantic Scholar.`, ...(await lookupArxivIdsViaFallback(error.ids, "semanticscholar")) }; } catch {
				if (!allowOpenAlexFallback) throw error;
				try { return { fallbackNote: `arXiv and Semantic Scholar were unavailable (${error.message}); these records are from OpenAlex.`, ...(await lookupArxivIdsViaFallback(error.ids, "openalex")) }; } catch { throw error; }
			}
		}
		throw error;
	}
}

async function scienceDatabaseSearch(params: ScienceDatabaseSearchParams): Promise<Record<string, unknown>> {
	if (params.source === "arxiv") return searchArxivWithFallback(params);
	if (params.source === "biorxiv" || params.source === "medrxiv") return searchPreprints(params, params.source);
	if (params.source === "pubmed") return searchPubMed(params);
	if (params.source === "crossref") return searchCrossref(params);
	if (params.source === "europepmc") return searchEuropePmc(params);
	const openAlex = () => searchOpenAlex({ limit: params.limit, query: params.query, source: "openalex" });
	const semanticScholar = () => searchSemanticScholar({ ...params, source: "semanticscholar" });
	if (params.source === "semanticscholar") {
		return withIndexFallback(semanticScholar, openAlex, (reason) => `Semantic Scholar was unavailable (${reason}); these results are from OpenAlex.`);
	}
	try {
		return await withIndexFallback(openAlex, OPENALEX_LOOKUP_QUERY.test(params.query.trim()) ? undefined : semanticScholar, (reason) => `OpenAlex was unavailable (${reason}); these results are from Semantic Scholar.`);
	} catch (error) {
		const arxivId = error instanceof Error ? /^OpenAlex has no work for doi:10\.48550\/arxiv\.(.+)$/i.exec(error.message)?.[1] : undefined;
		if (!arxivId) throw error;
		return { fallbackNote: `OpenAlex has no record of this arXiv DOI yet, so it was looked up on arXiv (${arxivId}).`, ...(await searchArxivWithFallback({ ...params, source: "arxiv", query: arxivId }, false)) };
	}
}

export function registerScienceDatabaseTools(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "feynman_science_database_search",
		label: "Science Database Search",
		description: "Search read-only scholarly literature databases: Semantic Scholar (citation-sorted by default), OpenAlex, arXiv ID lookup, PubMed (search, metadata, ID conversion, related articles, citation matching, copyright, PMC full-text routing), Europe PMC (metadata and open-access full-text sections), bioRxiv/medRxiv preprints, and Crossref DOI metadata with retraction and correction notices. Returns stable identifiers, bounded section snippets when requested, source URLs, and endpoint provenance.",
		promptSnippet: "Search Semantic Scholar, OpenAlex, PubMed, Europe PMC metadata and open-access full-text sections, bioRxiv/medRxiv, or Crossref, or look up arXiv IDs, for source-backed literature evidence.",
		promptGuidelines: [
			"Use feynman_science_database_search to find and pin down papers before making source-backed claims: Semantic Scholar for general discovery (prefer the default citation-count sort, which surfaces seminal work and is the least rate-limited; use sort=pub_date only when recency matters); OpenAlex for cross-discipline works (prefix the query with `semantic:` for embedding search that finds conceptual and recent matches keyword search misses), citation graphs, authors, venues, and OA status; arXiv only to look up known arXiv IDs (it has no topic search); PubMed for biomedical search, PMID metadata, PMID/PMCID/DOI conversion, related articles, citation matching, and copyright checks; Europe PMC for open-access full-text section snippets; bioRxiv/medRxiv for preprint DOI lookup, date/category windows, and published-preprint links; Crossref for DOI metadata and retraction or correction notices (pass the DOI alone as the query).",
			"Exact literature modes: `openalex_search_works`, `openalex_get_work`, `openalex_citations`, `openalex_references`, `openalex_search_authors`, `openalex_get_author`, `openalex_venue_info`, and `arxiv_get_papers` (the arxiv source also accepts bare IDs such as 2309.08600). PubMed accepts `pmid:`, `convert:`, `related:`, `fulltext:`, `copyright:`, and `citation` prefixes; Europe PMC accepts `fulltext:`/`sections:` with a PMCID or PMID.",
			"Preserve returned PMIDs, PMCIDs, DOIs, arXiv IDs, Semantic Scholar paper IDs, preprint DOIs, OpenAlex W/A/S IDs, author ORCIDs, citation/reference counts, OA status, Europe PMC full-text statuses and section inventories, source URLs, and endpoint provenance in research artifacts and answers.",
			"Treat database summaries as retrieval evidence, then verify decisive claims against the full paper when needed.",
		],
		prepareArguments: (args) => {
			if (!args || typeof args !== "object" || Array.isArray(args)) return args as never;
			const input = { ...(args as Record<string, unknown>) };
			for (const key of ["sort", "limit"]) if (input[key] === null || input[key] === "" || input[key] === "null") delete input[key];
			if (typeof input.sort === "string") input.sort = input.sort.trim().toLowerCase();
			if (typeof input.sort === "string" && /^citations?(_?count)?$/.test(input.sort)) delete input.sort;
			if (typeof input.limit === "string" && /^\d+$/.test(input.limit.trim())) input.limit = Number(input.limit);
			return input as never;
		},
		parameters: Type.Object({
			source: Type.Unsafe({ description: "Database to search.", enum: [...SCIENCE_DATABASE_SOURCE_IDS], type: "string" }),
			query: Type.String({ description: "Search query, exact literature command, identifier, paper title, or DOI. Examples: semantic: spending more inference compute instead of a bigger model year_from=2024, openalex_search_works:CRISPR year_from=2024 open_access_only=true, openalex_get_work:W2741809807, openalex_citations:W2741809807, openalex_search_authors:Jennifer Doudna, arxiv_get_papers:2309.08600,2401.00001, pmid:35486828, convert:35486828 id_type=pmid, fulltext:PMC9046468, citation journal=Nature year=2022 volume=604 first_page=123 author=Doudna." }),
			limit: Type.Optional(Type.Number({ description: `Maximum records to return. Defaults to ${DEFAULT_LIMIT}, max ${MAX_LIMIT}.` })),
			sort: Type.Optional(Type.Union([Type.Literal("relevance"), Type.Literal("pub_date")], {
				description: "PubMed sort order. For semanticscholar, prefer the default citation-count sort; use pub_date (newest first) only when recency matters. relevance falls back to the default when the anonymous pool is rate-limited. Ignored for other sources.",
			})),
		}),
		async execute(_toolCallId, params) {
			try {
				const result = await scienceDatabaseSearch(params as ScienceDatabaseSearchParams);
				return { content: [{ type: "text", text: formatText(result) }], details: result };
			} catch (error) {
				if (!isTimeout(error)) throw error;
				throw new Error(`${params.source} did not respond within ${REQUEST_TIMEOUT_MS / 1000} s. Retry, or search another source.`);
			}
		},
	});
}

export const testableScienceDatabases = { scienceDatabaseSearch };
