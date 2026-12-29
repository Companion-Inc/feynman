import { withNcbiRateLimit } from "./ncbi-rate-limit.js";
import { copyrightFromPubmedXml, parseFullTextXml, parsePubmedArticles } from "./science-database-pubmed-parsers.js";
import {
	cleanQuery, DEFAULT_LIMIT, doiUrl, listValue, MAX_LIMIT, numberValue, prune,
	recordValue, REQUEST_TIMEOUT_MS, safeLimit, scalarString, SCIENCE_DB_SCHEMA, sleep, withTimeout,
} from "./science-database-utils.js";

export type PubMedSearchParams = { limit?: number; query: string; sort?: "pub_date" | "relevance" };
type CitationInput = { author?: string; first_page?: string; journal?: string; key?: string; volume?: string; year?: string };

const NCBI_EUTILS_BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const PMC_IDCONV_URL = "https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/";
const NCBI_EUTILS_DOCS = "https://www.ncbi.nlm.nih.gov/books/NBK25499/";
const PMC_IDCONV_DOCS = "https://pmc.ncbi.nlm.nih.gov/tools/id-converter-api/";
const EUROPE_PMC_DOCS = "https://europepmc.org/RestfulWebService";
const EUROPE_PMC_REST_BASE = "https://www.ebi.ac.uk/europepmc/webservices/rest";
const OPTION_PATTERN = /(?:^|\s)([a-zA-Z_][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s;]+))/g;

let requestTimeoutMs = REQUEST_TIMEOUT_MS;
export const setRequestTimeoutForTests = (ms: number): void => { requestTimeoutMs = ms > 0 ? ms : REQUEST_TIMEOUT_MS; };

const pubmedUrl = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
const pmcUrl = (pmcid: string) => `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`;
const scrubEndpoint = (endpoint: string) => {
	const url = new URL(endpoint);
	if (url.searchParams.has("api_key")) url.searchParams.set("api_key", "[redacted]");
	return url.toString();
};
const ncbiParams = (includeKey = true): Record<string, string> => {
	const email = process.env.NCBI_EMAIL?.trim();
	const apiKey = includeKey ? process.env.NCBI_API_KEY?.trim() : undefined;
	return { tool: "feynman", ...(email ? { email } : {}), ...(apiKey ? { api_key: apiKey } : {}) };
};
const eutilsUrl = (endpoint: string, params: Record<string, string>): URL => {
	const url = new URL(`${NCBI_EUTILS_BASE}/${endpoint}`);
	url.search = new URLSearchParams({ ...params, ...ncbiParams() }).toString();
	return url;
};
const idconvUrl = (ids: string[], idtype: string): URL => {
	const url = new URL(PMC_IDCONV_URL);
	url.search = new URLSearchParams({ ids: ids.slice(0, MAX_LIMIT).join(","), format: "json", idtype, ...ncbiParams(false) }).toString();
	return url;
};
const pubmedMeta = (mode: string, query: string, endpoints: string[], payload: Record<string, unknown>, docs: string | string[] = NCBI_EUTILS_DOCS): Record<string, unknown> => ({
	schema: SCIENCE_DB_SCHEMA, source: "pubmed", mode, query, ...payload, provenance: { docs, endpoints },
});

async function send<T>(url: URL, accept: string, read: (response: Response) => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt += 1) {
		const result = await withNcbiRateLimit(url, () =>
			withTimeout(requestTimeoutMs, async (signal): Promise<{ retry: true } | { value: T }> => {
				const res = await fetch(url, { headers: { accept, "user-agent": "feynman-pubmed-tools/1.0 (https://github.com/Companion-Inc/feynman)" }, signal });
				if (res.status === 429 && attempt === 0) return { retry: true };
				return { value: await read(res) };
			}),
		);
		if ("value" in result) return result.value;
		await sleep(1500);
	}
}

const assertOk = (res: Response) => { if (!res.ok) throw new Error(`PubMed request failed: ${res.status} ${res.statusText}`); };
const fetchJson = (url: URL) => send(url, "application/json", async (r) => { assertOk(r); return recordValue(await r.json()); });
const fetchText = (url: URL, accept = "application/xml,text/xml,text/plain,*/*") => send(url, accept, async (r) => { assertOk(r); return r.text(); });
const fetchOptionalText = (url: URL) =>
	send(url, "application/xml,text/xml,*/*", async (r) => (r.status === 404 ? { status: 404 as number, text: undefined as string | undefined } : (assertOk(r), { status: r.status, text: await r.text() })));

function queryOptions(query: string): Record<string, string> {
	const options: Record<string, string> = {};
	for (const m of query.matchAll(OPTION_PATTERN)) options[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
	return options;
}

const removeOptions = (query: string) => query.replace(OPTION_PATTERN, " ").replace(/\s+/g, " ").trim();
const stripMode = (query: string, modes: string[]) => query.trim().replace(new RegExp(`^(?:${modes.join("|")})(?::|\\s+)\\s*`, "i"), "").trim();
const splitIds = (value?: string) => (value ? value.split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean) : []);

function parseIdList(query: string, modes: string[], optionKeys = ["ids", "pmids", "pmcids"]): string[] {
	const body = stripMode(query, modes);
	const options = queryOptions(body);
	const seen = new Set<string>();
	return [...optionKeys.flatMap((k) => splitIds(options[k])), ...splitIds(removeOptions(body))].filter((id) => {
		const k = id.toLowerCase();
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

async function searchArticles(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query, "PubMed search requires a non-empty query.");
	const options = queryOptions(query);
	const searchTerm = removeOptions(stripMode(query, ["search"])) || query;
	const limit = safeLimit(params.limit ?? numberValue(options.max_results) ?? numberValue(options.max));
	const retstart = Math.max(0, Math.floor(numberValue(options.retstart) ?? 0));
	const searchUrl = eutilsUrl("esearch.fcgi", {
		db: "pubmed", retmode: "json", retmax: String(limit), retstart: String(retstart), sort: options.sort ?? params.sort ?? "relevance", term: searchTerm,
		...(options.date_from || options.date_to ? { datetype: options.datetype ?? "pdat" } : {}),
		...(options.date_from ? { mindate: options.date_from } : {}),
		...(options.date_to ? { maxdate: options.date_to } : {}),
	});
	const esearch = recordValue((await fetchJson(searchUrl)).esearchresult);
	const ids = listValue(esearch.idlist).map(scalarString).filter((id): id is string => Boolean(id));
	const endpoints = [scrubEndpoint(searchUrl.toString())];
	const total = numberValue(esearch.count);
	if (!ids.length) {
		return pubmedMeta("search", searchTerm, endpoints, { totalCount: total ?? 0, returned: 0, queryTranslation: scalarString(esearch.querytranslation), hasMore: false, results: [] });
	}
	const summaryUrl = eutilsUrl("esummary.fcgi", { db: "pubmed", id: ids.join(","), retmode: "json" });
	endpoints.push(scrubEndpoint(summaryUrl.toString()));
	const result = recordValue((await fetchJson(summaryUrl)).result);
	const results = ids.flatMap((id) => {
		const doc = recordValue(result[id]);
		if (!Object.keys(doc).length) return [];
		const doi = scalarString(recordValue(listValue(doc.articleids).find((a) => scalarString(recordValue(a).idtype)?.toLowerCase() === "doi")).value);
		return [prune({
			pmid: id, title: scalarString(doc.title), journal: scalarString(doc.fulljournalname) ?? scalarString(doc.source),
			publicationDate: scalarString(doc.pubdate) ?? scalarString(doc.epubdate),
			authors: listValue(doc.authors).map((a) => scalarString(recordValue(a).name)).filter((n): n is string => Boolean(n)).slice(0, 8),
			doi, publicationTypes: listValue(doc.pubtype).map(scalarString).filter(Boolean), url: pubmedUrl(id), doiUrl: doiUrl(doi),
		})];
	});
	const totalCount = total ?? results.length;
	return pubmedMeta("search", searchTerm, endpoints, { totalCount, returned: results.length, retstart, queryTranslation: scalarString(esearch.querytranslation), hasMore: retstart + results.length < totalCount, results });
}

async function fetchArticleMetadata(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const pmids = parseIdList(params.query, ["metadata", "article", "get", "pmid"], ["pmids", "ids"]);
	if (!pmids.length) throw new Error("PubMed metadata lookup requires at least one PMID.");
	const url = eutilsUrl("efetch.fcgi", { db: "pubmed", id: pmids.slice(0, MAX_LIMIT).join(","), retmode: "xml" });
	const results = parsePubmedArticles(await fetchText(url));
	return pubmedMeta("metadata", params.query, [scrubEndpoint(url.toString())], {
		requestedPmids: pmids, returned: results.length, results, importantLegalNotice: "Cite PubMed and returned DOI links when using article metadata in answers.",
	});
}

async function convertArticleIds(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const options = queryOptions(params.query);
	const ids = parseIdList(params.query, ["convert", "id", "ids"], ["ids"]);
	if (!ids.length) throw new Error("PubMed ID conversion requires ids, for example convert:35486828 id_type=pmid.");
	const idType = (options.id_type ?? options.idtype ?? "pmid").toLowerCase();
	const url = idconvUrl(ids, idType);
	const results = listValue((await fetchJson(url)).records).map((item) => {
		const r = recordValue(item);
		const pmid = scalarString(r.pmid);
		const pmcid = scalarString(r.pmcid);
		const doi = scalarString(r.doi);
		return prune({ requestedId: scalarString(r["requested-id"]) ?? scalarString(r.requested_id), pmid, pmcid, doi, status: scalarString(r.status), error: scalarString(r.errmsg), pubmedUrl: pmid ? pubmedUrl(pmid) : undefined, pmcUrl: pmcid ? pmcUrl(pmcid) : undefined, doiUrl: doiUrl(doi) });
	});
	return pubmedMeta("id-conversion", params.query, [scrubEndpoint(url.toString())], { idType, returned: results.length, results }, PMC_IDCONV_DOCS);
}

async function relatedArticles(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const options = queryOptions(params.query);
	const pmids = parseIdList(params.query, ["related", "link", "links"], ["pmids", "ids"]);
	if (!pmids.length) throw new Error("PubMed related-article lookup requires at least one PMID.");
	const linkType = options.link_type ?? options.linkname ?? "pubmed_pubmed";
	const maxResults = safeLimit(numberValue(options.max_results) ?? numberValue(options.max) ?? params.limit ?? DEFAULT_LIMIT);
	const url = eutilsUrl("elink.fcgi", { dbfrom: "pubmed", db: linkType.split("_")[1] || "pubmed", id: pmids.slice(0, MAX_LIMIT).join(","), retmode: "json", linkname: linkType });
	const linksets = listValue((await fetchJson(url)).linksets).map((item) => {
		const ls = recordValue(item);
		return {
			dbfrom: scalarString(ls.dbfrom),
			ids: listValue(ls.ids).map(scalarString).filter(Boolean),
			linksetdbs: listValue(ls.linksetdbs).map((db) => {
				const r = recordValue(db);
				return { dbto: scalarString(r.dbto), linkname: scalarString(r.linkname), links: listValue(r.links).map(scalarString).filter(Boolean).slice(0, maxResults) };
			}),
		};
	});
	const returned = linksets.reduce((sum, ls) => sum + ls.linksetdbs.reduce((acc, db) => acc + db.links.length, 0), 0);
	return pubmedMeta("related", params.query, [scrubEndpoint(url.toString())], { linkType, requestedPmids: pmids, linksets, returned });
}

async function fullTextArticles(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const ids = parseIdList(params.query, ["fulltext", "full-text", "pmc"], ["pmcids", "ids"]);
	if (!ids.length) throw new Error("PubMed full-text lookup requires a PMCID, for example fulltext:PMC5815332.");
	const endpoints: string[] = [];
	const results: Record<string, unknown>[] = [];
	for (const raw of ids.slice(0, Math.min(safeLimit(params.limit), 5))) {
		const clean = raw.trim().replace(/^pmcid\s*:/i, "");
		const pmcid = /^\d+$/.test(clean) ? `PMC${clean}` : clean.toUpperCase();
		const availabilityUrl = new URL(`${EUROPE_PMC_REST_BASE}/search`);
		availabilityUrl.search = new URLSearchParams({ query: `PMCID:${pmcid}`, format: "json", resultType: "core", pageSize: "1" }).toString();
		endpoints.push(availabilityUrl.toString());
		const hit = recordValue(listValue(recordValue((await fetchJson(availabilityUrl)).resultList).result)[0]);
		if (scalarString(hit.pmcid)?.toUpperCase() !== pmcid) {
			results.push({ inputId: raw, pmcid, found: false, fullTextAvailable: false, fullTextStatus: "not_found", detail: "PMCID did not resolve via Europe PMC." });
			continue;
		}
		const base = { inputId: raw, pmcid, pmid: scalarString(hit.pmid) ?? scalarString(hit.id), doi: scalarString(hit.doi), title: scalarString(hit.title), found: true, fullTextAvailable: false, url: pmcUrl(pmcid) };
		if (String(hit.isOpenAccess ?? "").toUpperCase() !== "Y") {
			results.push(prune({ ...base, fullTextStatus: "not_open_access" }));
			continue;
		}
		const fullTextUrl = new URL(`${EUROPE_PMC_REST_BASE}/${pmcid}/fullTextXML`);
		endpoints.push(fullTextUrl.toString());
		const fetched = await fetchOptionalText(fullTextUrl);
		results.push(fetched.text ? parseFullTextXml(fetched.text, pmcid, hit) : prune({ ...base, fullTextStatus: fetched.status === 404 ? "xml_not_available" : "not_retrieved" }));
	}
	return pubmedMeta("fulltext", params.query, endpoints, {
		delegatedSource: "Europe PMC open-access fullTextXML", returned: results.length, results,
		importantLegalNotice: "Cite PubMed/PMC and DOI links when using returned full-text section snippets.",
	}, [NCBI_EUTILS_DOCS, EUROPE_PMC_DOCS]);
}

async function copyrightStatus(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const pmids = parseIdList(params.query, ["copyright", "license"], ["pmids", "ids"]);
	if (!pmids.length) throw new Error("PubMed copyright lookup requires at least one PMID.");
	const convUrl = idconvUrl(pmids, "pmid");
	const efetchUrl = eutilsUrl("efetch.fcgi", { db: "pubmed", id: pmids.slice(0, MAX_LIMIT).join(","), retmode: "xml" });
	const endpoints = [scrubEndpoint(convUrl.toString()), scrubEndpoint(efetchUrl.toString())];
	const idMap = new Map<string, Record<string, unknown>>();
	for (const item of listValue((await fetchJson(convUrl)).records)) {
		const r = recordValue(item);
		const pmid = scalarString(r.pmid) ?? scalarString(r["requested-id"]);
		if (pmid) idMap.set(pmid, r);
	}
	const pubmedCopyright = copyrightFromPubmedXml(await fetchText(efetchUrl));
	const results: Record<string, unknown>[] = [];
	for (const pmid of pmids.slice(0, MAX_LIMIT)) {
		const mapped = idMap.get(pmid) ?? {};
		const pmcid = scalarString(mapped.pmcid);
		const doi = scalarString(mapped.doi);
		const pubmed = pubmedCopyright.get(pmid) ?? {};
		let pmcLicense: Record<string, unknown> | undefined;
		let pmcCopyright: Record<string, unknown> | undefined;
		if (pmcid) {
			const fullTextUrl = new URL(`${EUROPE_PMC_REST_BASE}/${pmcid.toUpperCase()}/fullTextXML`);
			endpoints.push(fullTextUrl.toString());
			const fetched = await fetchOptionalText(fullTextUrl);
			if (fetched.text) {
				const full = parseFullTextXml(fetched.text, pmcid.toUpperCase(), { pmid, doi });
				pmcLicense = recordValue(full.license);
				pmcCopyright = recordValue(full.copyright);
			}
		}
		const hasPmcLicenseOrCopyright = Boolean(
			scalarString(pmcLicense?.type) ||
			scalarString(pmcLicense?.url) ||
			scalarString(pmcCopyright?.statement) ||
			numberValue(pmcCopyright?.year) !== undefined,
		);
		const source = hasPmcLicenseOrCopyright ? "pmc" : scalarString(pubmed.copyright) ? "pubmed" : "not_available";
		results.push(prune({
			pmid, pmcid, doi,
			copyright: prune({ statement: scalarString(pmcCopyright?.statement) ?? scalarString(pubmed.copyright), year: numberValue(pmcCopyright?.year) }),
			license: prune({ type: scalarString(pmcLicense?.type), url: scalarString(pmcLicense?.url), isOpenAccess: Boolean(recordValue(pmcLicense).isOpenAccess) }),
			source, checkedSources: ["pubmed", ...(pmcid ? ["pmc"] : [])],
			availableAt: prune({ pubmedUrl: pubmedUrl(pmid), pmcUrl: pmcid ? pmcUrl(pmcid) : undefined, doiUrl: doiUrl(doi) }),
		}));
	}
	return pubmedMeta("copyright", params.query, endpoints, {
		returned: results.length, results,
		summary: {
			totalChecked: results.length,
			foundInPubmed: results.filter((r) => r.source === "pubmed").length,
			foundInPmc: results.filter((r) => r.source === "pmc").length,
			notFound: results.filter((r) => r.source === "not_available").length,
			openAccessCount: results.filter((r) => recordValue(r.license).isOpenAccess === true).length,
		},
	}, [NCBI_EUTILS_DOCS, PMC_IDCONV_DOCS, EUROPE_PMC_DOCS]);
}

async function citationLookup(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const citations = stripMode(params.query, ["citation", "citmatch"])
		.split(/\s*;\s*/).map((c) => c.trim()).filter(Boolean)
		.map((chunk, i) => {
			const o = queryOptions(chunk);
			return prune({ journal: o.journal, year: o.year, volume: o.volume, first_page: o.first_page ?? o.page, author: o.author, key: o.key ?? `citation-${i + 1}` }) as CitationInput;
		})
		.filter((c) => c.journal || c.year || c.first_page || c.author);
	if (!citations.length) throw new Error("PubMed citation lookup requires fields like citation journal=Nature year=2020 volume=580 first_page=123 author=Smith.");
	const bdata = citations.slice(0, MAX_LIMIT).map((c) => [c.journal ?? "", c.year ?? "", c.volume ?? "", c.first_page ?? "", c.author ?? "", c.key ?? "", ""].join("|")).join("\n");
	const url = eutilsUrl("ecitmatch.cgi", { db: "pubmed", retmode: "text", bdata });
	const lines = (await fetchText(url, "text/plain,*/*")).trim().split(/\r?\n/).filter(Boolean);
	const results = citations.map((c, i) => {
		const pmid = (lines[i] ?? "").split("|")[6]?.trim() || undefined;
		return prune({ ...c, pmid, status: pmid ? "found" : "not_found", pubmedUrl: pmid ? pubmedUrl(pmid) : undefined });
	});
	return pubmedMeta("citation-lookup", params.query, [scrubEndpoint(url.toString())], { returned: results.length, results });
}

export async function searchPubMed(params: PubMedSearchParams): Promise<Record<string, unknown>> {
	const clean = params.query.trim();
	if (/^(?:convert|ids?)(?::|\s+)/i.test(clean)) return convertArticleIds(params);
	if (/^(?:metadata|article|get|pmid)(?::|\s+)/i.test(clean) || /^\d+(?:[\s,;]+\d+)*$/.test(clean)) return fetchArticleMetadata(params);
	if (/^(?:related|links?)(?::|\s+)/i.test(clean)) return relatedArticles(params);
	if (/^(?:fulltext|full-text|pmc)(?::|\s+)/i.test(clean) || /^PMC\d+$/i.test(clean)) return fullTextArticles(params);
	if (/^(?:copyright|license)(?::|\s+)/i.test(clean)) return copyrightStatus(params);
	if (/^(?:citation|citmatch)(?::|\s+)/i.test(clean)) return citationLookup(params);
	return searchArticles(params);
}
