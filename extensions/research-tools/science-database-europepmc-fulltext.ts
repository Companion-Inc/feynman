import { XMLParser } from "fast-xml-parser";

import { jatsAttribute, jatsChildren, jatsDescendants, jatsNodes, jatsText, parseOrderedJats } from "./jats-text.js";
import {
	cleanQuery, listValue, numberValue, parseRetryAfterMs, recordValue, safeLimit,
	scalarString, SCIENCE_DB_SCHEMA, SCIENCE_DB_USER_AGENT, sleep, truncateText, withTimeout,
} from "./science-database-utils.js";

export type EuropePmcFullTextSearchParams = { limit?: number; query: string };
type InputId = { inputId: string; type: "pmcid" | "pmid" | "unknown" };

const REQUEST_TIMEOUT_MS = 30_000;
const DEADLINE_MS = 40_000;
const EUROPE_PMC_REST_BASE = "https://www.ebi.ac.uk/europepmc/webservices/rest";
const EUROPE_PMC_DOCS = "https://europepmc.org/RestfulWebService";
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const xmlParser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });
const IMRAD_BY_TYPE: Record<string, string> = { conclusion: "conclusion", conclusions: "conclusion", discussion: "discussion", intro: "introduction", introduction: "introduction", methods: "methods", results: "results" };
const IMRAD_BY_TITLE: Array<[RegExp, string]> = [
	[/^(introduction|background)\b/, "introduction"],
	[/^(materials?\s+and\s+methods?|methods?|methodology|experimental procedures?|online methods)\b/, "methods"],
	[/^results?\s+and\s+discussion\b/, "results_and_discussion"],
	[/^(results?|findings)\b/, "results"],
	[/^discussion\b/, "discussion"],
	[/^(conclusions?|summary)\b/, "conclusion"],
];

export const isEuropePmcFullTextQuery = (query: string): boolean =>
	/^(?:(?:fulltext|full-text|jats|sections)(?::|\s+)|PMC\d+$|pmcid\s*:\s*(?:PMC)?\d+$|pmid\s*:\s*\d+$)/i.test(query.trim());

function normalizeInputId(raw: string): InputId | undefined {
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	try {
		const url = new URL(trimmed);
		const parts = url.pathname.split("/").filter(Boolean);
		const extracted =
			/^(?:www\.)?ncbi\.nlm\.nih\.gov$/i.test(url.hostname) && parts[0] === "pmc" && parts[1] === "articles" ? parts[2]
				: /^pmc\.ncbi\.nlm\.nih\.gov$/i.test(url.hostname) && parts[0] === "articles" ? parts[1]
					: /^(?:www\.)?europepmc\.org$/i.test(url.hostname) ? (parts[0] === "articles" ? parts[1] : parts[0] === "article" ? parts[2] : undefined)
						: undefined;
		if (extracted) return normalizeInputId(extracted);
	} catch {}
	const clean = trimmed
		.replace(/^(?:pmcid|pmid)\s*:\s*/i, "")
		.replace(/^https?:\/\/(?:(?:www\.)?ncbi\.nlm\.nih\.gov\/pmc|pmc\.ncbi\.nlm\.nih\.gov|europepmc\.org)\/articles\//i, "")
		.replace(/[/?#].*$/, "");
	if (/^PMC\d+$/i.test(clean)) return { inputId: clean.toUpperCase(), type: "pmcid" };
	if (/^\d+$/.test(clean)) return { inputId: clean, type: "pmid" };
	return { inputId: trimmed, type: "unknown" };
}

function parseInputIds(query: string, limit: number): InputId[] {
	const raw = query.replace(/^(?:fulltext|full-text|jats|sections)(?::|\s+)\s*/i, "").trim();
	const options: Record<string, string> = {};
	for (const m of raw.matchAll(/(?:^|\s)([a-zA-Z_][\w-]*)=([^\s]+)/g)) options[m[1]!.toLowerCase()] = m[2]!;
	const rest = raw.replace(/(?:^|\s)[a-zA-Z_][\w-]*=[^\s]+/g, " ").replace(/\s+/g, " ").trim();
	const seen = new Set<string>();
	const ids: InputId[] = [];
	for (const token of [options.pmcid, options.pmid, ...rest.split(/[\s,;]+/)].filter((v): v is string => Boolean(v))) {
		const n = normalizeInputId(token);
		if (!n || seen.has(`${n.type}:${n.inputId}`)) continue;
		seen.add(`${n.type}:${n.inputId}`);
		ids.push(n);
		if (ids.length >= limit) break;
	}
	if (!ids.length) throw new Error("Informe um PMCID ou PMID para buscar o texto integral no Europe PMC, por exemplo fulltext:PMC5815332.");
	return ids;
}

async function fetchWithRetry(url: URL, accept: string): Promise<Response> {
	for (let attempt = 0; attempt <= 1; attempt += 1) {
		try {
			const res = await withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetch(url, { headers: { accept, "user-agent": SCIENCE_DB_USER_AGENT }, signal }));
			if (attempt < 1 && RETRY_STATUSES.has(res.status)) {
				await sleep(Math.min(parseRetryAfterMs(res.headers.get("retry-after")) ?? 2 ** (attempt + 1) * 1000, 10_000));
				continue;
			}
			return res;
		} catch (error) {
			if (attempt >= 1) throw error;
			await sleep(Math.min(2 ** (attempt + 1) * 1000, 10_000));
		}
	}
	throw new Error("A solicitação ao Europe PMC falhou antes de receber uma resposta.");
}

const unavailable = (endpoints: string[], base: Record<string, unknown>, fullTextStatus: string, detail: string) => ({
	endpoints, result: { ...base, fullTextAvailable: false, fullTextStatus, detail },
});

function findFirst(value: unknown, key: string): unknown {
	const record = recordValue(value);
	if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
	for (const item of Object.values(record)) {
		for (const child of Array.isArray(item) ? item : [item]) {
			if (child && typeof child === "object") { const found = findFirst(child, key); if (found !== undefined) return found; }
		}
	}
	return undefined;
}

function countTags(value: unknown, targetKey: string, parentKey?: string, requiredParent?: string): number {
	let total = 0;
	for (const [key, childValue] of Object.entries(recordValue(value))) {
		const children = listValue(childValue);
		if (key === targetKey && (!requiredParent || parentKey === requiredParent)) total += children.length;
		for (const child of children) if (child && typeof child === "object") total += countTags(child, targetKey, key, requiredParent);
	}
	return total;
}

function parseJats(xml: string): Record<string, unknown> {
	const article = recordValue(recordValue(xmlParser.parse(xml)).article);
	const sectionNodes = listValue(recordValue(findFirst(article, "body")).sec);
	const orderedArticle = jatsChildren(parseOrderedJats(xml), "article")[0];
	const orderedSections = jatsChildren(jatsDescendants(orderedArticle, "body")[0], "sec");
	const sections = sectionNodes.map((section, index) => {
		const secType = scalarString(recordValue(section)["@_sec-type"]);
		const title = truncateText(jatsText(jatsChildren(orderedSections[index], "title")[0]), 240);
		const text = jatsText(orderedSections[index], new Set(["fig", "table-wrap", "ref-list"]));
		const imrad = (secType && IMRAD_BY_TYPE[secType.trim().toLowerCase()]) || IMRAD_BY_TITLE.find(([p]) => p.test((title ?? "").trim().toLowerCase().replace(/^[0-9ivx]+[.):\s]+/, "")))?.[1] || "other";
		return { index, title, secType, imrad, charCount: text.length, textSnippet: truncateText(text, 1_200) };
	});
	const captions = (tag: "fig" | "table-wrap") =>
		jatsNodes(orderedArticle, tag).slice(0, 8).map((node) => {
			const children = jatsChildren(node, tag)[0];
			return { id: jatsAttribute(node, "id"), label: truncateText(jatsText(jatsChildren(children, "label")[0]), 80), caption: truncateText(jatsText(jatsChildren(children, "caption")[0]), 600) };
		});
	return {
		title: truncateText(jatsText(jatsDescendants(orderedArticle, "article-title")[0]), 500),
		abstract: truncateText(jatsText(jatsDescendants(orderedArticle, "abstract")[0]), 2_000),
		sectionCount: sections.length,
		sectionInventory: sections.map(({ index, title, imrad, charCount }) => ({ index, title, imrad, charCount })),
		sections: sections.slice(0, 10),
		figureCaptions: captions("fig"),
		tableCaptions: captions("table-wrap"),
		nFigures: countTags(article, "fig"),
		nTables: countTags(article, "table-wrap"),
		nReferences: countTags(article, "ref", undefined, "ref-list"),
	};
}

async function fetchArticle(input: InputId, deadlineMs: number): Promise<{ endpoints: string[]; result: Record<string, unknown> }> {
	if (input.type === "unknown") {
		return unavailable([], { inputId: input.inputId, inputIdType: "unknown", found: false }, "invalid_id", "Formato de ID desconhecido. Informe um PMID, PMCID ou URL compatível do PubMed Central ou Europe PMC.");
	}
	const searchUrl = new URL(`${EUROPE_PMC_REST_BASE}/search`);
	searchUrl.search = new URLSearchParams({ query: input.type === "pmid" ? `EXT_ID:${input.inputId} AND SRC:MED` : `PMCID:${input.inputId}`, format: "json", resultType: "core", pageSize: "1" }).toString();
	const searchRes = await fetchWithRetry(searchUrl, "application/json");
	if (!searchRes.ok) throw new Error(`Falha na solicitação ao Europe PMC: ${searchRes.status} ${searchRes.statusText}`);
	const hit = recordValue(listValue(recordValue(recordValue(await searchRes.json()).resultList).result)[0]);
	const pmid = scalarString(hit.pmid) ?? scalarString(hit.id);
	const pmcid = scalarString(hit.pmcid)?.toUpperCase();
	if ((input.type === "pmid" ? pmid : pmcid) !== input.inputId) {
		return unavailable([searchUrl.toString()], { inputId: input.inputId, inputIdType: input.type, found: false }, "not_found", "A busca no Europe PMC não encontrou o ID.");
	}
	const source = scalarString(hit.source);
	const id = scalarString(hit.id);
	const flag = (v: unknown) => String(v ?? "").trim().toUpperCase() === "Y";
	const result: Record<string, unknown> = {
		inputId: input.inputId, inputIdType: input.type, found: true, id, source, pmid, pmcid,
		doi: scalarString(hit.doi), title: scalarString(hit.title), authors: scalarString(hit.authorString),
		journal: scalarString(hit.journalTitle) ?? scalarString(recordValue(recordValue(hit.journalInfo).journal).title),
		publicationYear: numberValue(hit.pubYear), isOpenAccess: flag(hit.isOpenAccess), inEuropePmc: flag(hit.inEPMC),
		inPmc: flag(hit.inPMC), license: scalarString(hit.license), citedByCount: numberValue(hit.citedByCount),
		abstract: truncateText(scalarString(hit.abstractText), 2_000),
		url: pmcid ? `https://europepmc.org/articles/${encodeURIComponent(pmcid)}` : source && id ? `https://europepmc.org/article/${encodeURIComponent(source)}/${encodeURIComponent(id)}` : undefined,
	};
	if (!result.isOpenAccess) return unavailable([searchUrl.toString()], result, "not_open_access", "isOpenAccess=N indica que o artigo está fora do acervo de textos integrais de acesso aberto do Europe PMC.");
	if (!pmcid) return unavailable([searchUrl.toString()], result, "no_pmcid", "O artigo não tem o PMCID exigido pelo fullTextXML.");
	if (Date.now() >= deadlineMs) return unavailable([searchUrl.toString()], result, "not_processed", "O prazo terminou antes da consulta ao fullTextXML. Tente novamente com menos IDs.");
	const xmlUrl = new URL(`${EUROPE_PMC_REST_BASE}/${encodeURIComponent(pmcid)}/fullTextXML`);
	const xmlRes = await fetchWithRetry(xmlUrl, "application/xml,text/xml,*/*");
	const endpoints = [searchUrl.toString(), xmlUrl.toString()];
	if (xmlRes.status === 404) return unavailable(endpoints, result, "xml_not_available", `O fullTextXML retornou HTTP 404 para ${pmcid}.`);
	if (!xmlRes.ok) throw new Error(`Falha na solicitação ao fullTextXML do Europe PMC: ${xmlRes.status} ${xmlRes.statusText}`);
	const xml = await xmlRes.text();
	if (!xml) return unavailable(endpoints, result, "xml_not_available", `O fullTextXML retornou HTTP ${xmlRes.status} para ${pmcid}.`);
	const parsed = parseJats(xml);
	return {
		endpoints,
		result: {
			...result, ...parsed, fullTextAvailable: true, fullTextStatus: "retrieved", rawXmlBytes: xml.length,
			title: scalarString(parsed.title) ?? result.title, abstract: scalarString(parsed.abstract) ?? result.abstract,
			contentPolicy: "A ferramenta limita o tamanho dos trechos de cada seção e não inclui o fullTextXML bruto na resposta.",
		},
	};
}

export async function searchEuropePmcFullText(params: EuropePmcFullTextSearchParams): Promise<Record<string, unknown>> {
	const query = cleanQuery(params.query, "Informe uma consulta para buscar o texto integral no Europe PMC.");
	const deadlineMs = Date.now() + DEADLINE_MS;
	const fetched: Array<{ endpoints: string[]; result: Record<string, unknown> }> = [];
	for (const input of parseInputIds(query, safeLimit(params.limit, 2, 5))) fetched.push(await fetchArticle(input, deadlineMs));
	const results = fetched.map((i) => i.result);
	return { schema: SCIENCE_DB_SCHEMA, source: "europepmc", query, mode: "fulltext", totalCount: results.length, returned: results.length, results, provenance: { docs: EUROPE_PMC_DOCS, endpoints: fetched.flatMap((i) => i.endpoints) } };
}
