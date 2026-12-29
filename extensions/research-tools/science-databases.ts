import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { createRequestPacer } from "./request-pacer.js";
import { ArxivTopicQueryError, ArxivUnavailableError, searchArxiv } from "./science-database-arxiv.js";
import { isEuropePmcFullTextQuery, searchEuropePmcFullText } from "./science-database-europepmc-fulltext.js";
import { OpenAlexDoiNotFoundError, searchOpenAlex } from "./science-database-openalex.js";
import { searchPreprints } from "./science-database-preprints.js";
import { searchPubMed } from "./science-database-pubmed.js";
import {
	arrayValue, cleanQuery, DEFAULT_LIMIT, doiUrl, formatText, isIndexUnavailable, MAX_LIMIT, numberValue,
	parseDoiQuery, parseRetryAfterMs, recordValue, REQUEST_TIMEOUT_MS, safeLimit, SCIENCE_DB_SCHEMA, ScienceDatabaseRequestError, sleep, stringValue, withTimeout,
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

async function fetchJson(url: URL, headers: Record<string, string> = {}): Promise<unknown> {
	return withTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
		const res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal });
		if (!res.ok) throw new ScienceDatabaseRequestError(`Falha na solicitação a ${url.hostname}: ${res.status} ${res.statusText}`, res.status, parseRetryAfterMs(res.headers.get("retry-after")));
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

type CrossrefNotice = { type: string; doi?: string; date?: string; sources: string[] };

// Crossref lists one notice once per reporting source (publisher, Retraction Watch).
function crossrefNotices(value: unknown): CrossrefNotice[] {
	const notices = new Map<string, CrossrefNotice>();
	for (const item of arrayValue(value)) {
		const entry = recordValue(item);
		const type = stringValue(entry.type);
		if (!type) continue;
		const doi = stringValue(entry.DOI);
		const key = `${type.toLowerCase()}|${doi?.toLowerCase() ?? ""}`;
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
		...(updatedBy.some((notice) => notice.type.toLowerCase() === "retraction") ? { isRetracted: true } : {}),
		...(updatedBy.length ? { updatedBy } : {}),
		...(updateTo.length ? { updateTo } : {}),
	};
}

async function searchCrossref(params: ScienceDatabaseSearchParams): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query);
	const mailto = process.env.CROSSREF_MAILTO?.trim() || process.env.NCBI_EMAIL?.trim();
	// Crossref's text search does not match DOIs, so a DOI goes to the record route.
	const lookupDoi = parseDoiQuery(query);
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
				note: `A Crossref não tem registro do DOI ${lookupDoi}. Alguns DOIs, como os do arXiv, são registrados em outros serviços. Tente a fonte arxiv ou openalex.`,
			};
		}
		if (!(error instanceof ScienceDatabaseRequestError) || error.status !== 429) throw error;
		throw new Error(mailto
			? "A Crossref limitou esta solicitação (HTTP 429). Aguarde alguns segundos e tente novamente ou consulte o DOI na fonte openalex."
			: "O acesso público à Crossref atingiu o limite de solicitações (HTTP 429). Defina CROSSREF_MAILTO com seu e-mail para usar a fila preferencial, aguarde e tente novamente ou consulte o DOI na fonte openalex.");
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
				throw new ScienceDatabaseRequestError("O Semantic Scholar rejeitou SEMANTIC_SCHOLAR_API_KEY (HTTP 403). Confira a chave ou remova a variável para usar o acesso compartilhado. Enquanto isso, pesquise na fonte openalex.", 403);
			}
			if (!(error instanceof ScienceDatabaseRequestError) || error.status !== 429) throw error;
			if (attempt >= maxAttempts) {
				throw new ScienceDatabaseRequestError(apiKey
					? `O Semantic Scholar limitou o uso desta chave de API (HTTP 429) após ${maxAttempts} tentativas. Aguarde e tente novamente ou pesquise na fonte openalex.`
					: `O acesso anônimo compartilhado do Semantic Scholar atingiu o limite de solicitações (HTTP 429) mesmo após uma nova tentativa. Defina SEMANTIC_SCHOLAR_API_KEY (chave gratuita em ${SEMANTIC_SCHOLAR_KEY_URL}) ou pesquise na fonte openalex.`, 429);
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
		note = `A busca por relevância atingiu o limite de solicitações (HTTP 429) no acesso anônimo compartilhado do Semantic Scholar. Estes resultados vêm da busca em lote, ordenados por número de citações. Para evitar esse limite, obtenha uma SEMANTIC_SCHOLAR_API_KEY gratuita em ${SEMANTIC_SCHOLAR_KEY_URL}`;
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

async function withIndexFallback(
	run: () => Promise<Record<string, unknown>>,
	fallback: (() => Promise<Record<string, unknown>>) | undefined,
	describe: (reason: string) => string,
): Promise<Record<string, unknown>> {
	try { return await run(); } catch (error) {
		if (!fallback || !isIndexUnavailable(error)) throw error;
		try { return { fallbackNote: describe(error.message), ...(await fallback()) }; } catch { throw error; }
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
				if (e instanceof OpenAlexDoiNotFoundError) notFound.push(id);
				else throw e;
			}
		}
	}
	return { schema: SCIENCE_DB_SCHEMA, source, query: ids.join(","), not_found: notFound, results, provenance: { endpoints } };
}

async function searchArxivWithFallback(params: ScienceDatabaseSearchParams, allowOpenAlexFallback = true): Promise<Record<string, unknown>> {
	try { return await searchArxiv(params); } catch (error) {
		if (error instanceof ArxivTopicQueryError) {
			return { fallbackNote: "A fonte arxiv só consulta artigos por ID. A busca por tema foi feita com a pesquisa semântica do OpenAlex.", ...(await searchOpenAlex({ limit: params.limit, query: `semantic: ${error.topic}`, source: "openalex" })) };
		}
		if (error instanceof ArxivUnavailableError) {
			try { return { fallbackNote: `O arXiv estava indisponível (${error.message}). Estes registros vêm do Semantic Scholar.`, ...(await lookupArxivIdsViaFallback(error.ids, "semanticscholar")) }; } catch {
				if (!allowOpenAlexFallback) throw error;
				try { return { fallbackNote: `O arXiv e o Semantic Scholar estavam indisponíveis (${error.message}). Estes registros vêm do OpenAlex.`, ...(await lookupArxivIdsViaFallback(error.ids, "openalex")) }; } catch { throw error; }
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
		return withIndexFallback(semanticScholar, openAlex, (reason) => `O Semantic Scholar estava indisponível (${reason}). Estes resultados vêm do OpenAlex.`);
	}
	try {
		const isLookup = OPENALEX_LOOKUP_QUERY.test(params.query.trim()) || Boolean(parseDoiQuery(params.query));
		return await withIndexFallback(openAlex, isLookup ? undefined : semanticScholar, (reason) => `O OpenAlex estava indisponível (${reason}). Estes resultados vêm do Semantic Scholar.`);
	} catch (error) {
		const arxivId = error instanceof OpenAlexDoiNotFoundError ? /^10\.48550\/arxiv\.(.+)$/i.exec(error.doi)?.[1] : undefined;
		if (!arxivId) throw error;
		return { fallbackNote: `O OpenAlex ainda não tem registro deste DOI do arXiv. A consulta foi feita no arXiv (${arxivId}).`, ...(await searchArxivWithFallback({ ...params, source: "arxiv", query: arxivId }, false)) };
	}
}

export function registerScienceDatabaseTools(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "feynman_science_database_search",
		label: "Pesquisa em bases científicas",
		description: "Consulta bases de literatura científica em modo de leitura. Inclui Semantic Scholar (por padrão, em ordem de citações), OpenAlex, arXiv por ID, PubMed (pesquisa, metadados, conversão de IDs, artigos relacionados, identificação de referências, direitos autorais e acesso ao texto integral no PMC), Europe PMC (metadados e seções do texto integral de acesso aberto), preprints do bioRxiv e medRxiv e metadados de DOI da Crossref com avisos de retratação e correção. Retorna identificadores estáveis, trechos de tamanho limitado quando solicitados, URLs das fontes e os endereços consultados.",
		promptSnippet: "Busca evidências na literatura pelo Semantic Scholar, OpenAlex, PubMed, Europe PMC (metadados e seções do texto integral de acesso aberto), bioRxiv, medRxiv ou Crossref, ou consulta IDs do arXiv.",
		promptGuidelines: [
			"Use feynman_science_database_search para encontrar e identificar artigos antes de fazer afirmações baseadas em fontes. Para buscas gerais, use o Semantic Scholar. Prefira a ordem padrão por citações, que destaca trabalhos fundamentais e tem menos restrições de uso. Use sort=pub_date apenas quando a data for importante. Consulte o OpenAlex para obras de várias áreas, grafos de citações, autores, veículos de publicação e condições de acesso aberto. Para encontrar conceitos e trabalhos recentes que escapam à busca por palavras-chave, use o prefixo `semantic:` na consulta ao OpenAlex para buscar por embeddings. Use o arXiv apenas para IDs conhecidos, pois ele não oferece busca por tema. Consulte o PubMed para pesquisas biomédicas, metadados por PMID, conversão de PMID/PMCID/DOI, artigos relacionados, identificação de referências e direitos autorais. Use o Europe PMC para trechos de seções do texto integral de acesso aberto. Consulte bioRxiv e medRxiv para DOIs de preprints, intervalos de datas, categorias e links para as versões publicadas. Consulte a Crossref para metadados de DOI e avisos de retratação ou correção, usando apenas o DOI como consulta.",
			"Os modos de consulta exata são `openalex_search_works`, `openalex_get_work`, `openalex_citations`, `openalex_references`, `openalex_search_authors`, `openalex_get_author`, `openalex_venue_info` e `arxiv_get_papers`. A fonte arxiv também aceita IDs sem prefixo, como 2309.08600. O PubMed aceita os prefixos `pmid:`, `convert:`, `related:`, `fulltext:`, `copyright:` e `citation`. O Europe PMC aceita `fulltext:` e `sections:` com um PMCID ou PMID.",
			"Nos arquivos de pesquisa e nas respostas, preserve os dados retornados, incluindo PMIDs, PMCIDs, DOIs, IDs do arXiv e de artigos do Semantic Scholar, DOIs de preprints, IDs W/A/S do OpenAlex, ORCIDs dos autores, contagens de citações e referências, condições de acesso aberto, disponibilidade do texto integral e listas de seções do Europe PMC, URLs das fontes e endereços consultados.",
			"Use os resumos das bases como evidência da busca. Quando necessário, verifique as afirmações decisivas no texto integral do artigo.",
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
			source: Type.Unsafe({ description: "Base de dados a consultar.", enum: [...SCIENCE_DATABASE_SOURCE_IDS], type: "string" }),
			query: Type.String({ description: "Consulta, comando de busca exata na literatura, identificador, título do artigo ou DOI. Exemplos de uso incluem semantic: aumentar o processamento na inferência em vez de ampliar o modelo year_from=2024, openalex_search_works:CRISPR year_from=2024 open_access_only=true, openalex_get_work:W2741809807, openalex_citations:W2741809807, openalex_search_authors:Jennifer Doudna, arxiv_get_papers:2309.08600,2401.00001, pmid:35486828, convert:35486828 id_type=pmid, fulltext:PMC9046468, citation journal=Nature year=2022 volume=604 first_page=123 author=Doudna." }),
			limit: Type.Optional(Type.Number({ description: `Número máximo de registros a retornar. O padrão é ${DEFAULT_LIMIT} e o limite é ${MAX_LIMIT}.` })),
			sort: Type.Optional(Type.Union([Type.Literal("relevance"), Type.Literal("pub_date")], {
				description: "Ordem dos resultados no PubMed. Para semanticscholar, prefira a ordem padrão por número de citações. Use pub_date (mais recentes primeiro) apenas quando a data for importante. O modo relevance volta à ordem padrão se o acesso anônimo atingir o limite de solicitações. As demais fontes ignoram este parâmetro.",
			})),
		}),
		async execute(_toolCallId, params) {
			try {
				const result = await scienceDatabaseSearch(params as ScienceDatabaseSearchParams);
				return { content: [{ type: "text", text: formatText(result) }], details: result };
			} catch (error) {
				if (!isTimeout(error)) throw error;
				throw new Error(`${params.source} não respondeu em ${REQUEST_TIMEOUT_MS / 1000} s. Tente novamente ou pesquise em outra fonte.`);
			}
		},
	});
}

export const testableScienceDatabases = { scienceDatabaseSearch };
