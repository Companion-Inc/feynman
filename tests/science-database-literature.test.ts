import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { registerScienceDatabaseTools } from "../extensions/research-tools/science-databases.js";

type Tool = {
	execute: (toolCallId: string, params: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; details: unknown }>;
	name: string;
};

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function registerTools(): Map<string, Tool> {
	const tools = new Map<string, Tool>();
	registerScienceDatabaseTools({
		registerTool(tool: Tool) {
			tools.set(tool.name, tool);
		},
	} as never);
	return tools;
}

function jsonResponse(body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}

function atomResponse(entries: string, total = 1, start = 0): Response {
	return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
	xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"
	xmlns:arxiv="http://arxiv.org/schemas/atom">
	<opensearch:totalResults>${total}</opensearch:totalResults>
	<opensearch:startIndex>${start}</opensearch:startIndex>
	${entries}
</feed>`, {
		status: 200,
		headers: { "content-type": "application/atom+xml" },
	});
}

function arxivEntry(id = "2309.08600v1"): string {
	return `<entry>
		<id>http://arxiv.org/abs/${id}</id>
		<title>Sparse Autoencoders Find Highly Interpretable Features</title>
		<summary> Sparse autoencoders reveal features. </summary>
		<author><name>Bricken</name></author>
		<published>2023-09-15T00:00:00Z</published>
		<updated>2023-09-15T00:00:00Z</updated>
		<arxiv:primary_category term="cs.LG" />
		<category term="cs.LG" />
		<arxiv:doi>10.48550/arXiv.2309.08600</arxiv:doi>
		<arxiv:journal_ref>Test Journal</arxiv:journal_ref>
		<arxiv:comment>12 pages</arxiv:comment>
		<link title="pdf" type="application/pdf" href="http://arxiv.org/pdf/${id}" />
	</entry>`;
}

function work(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id: "https://openalex.org/W4386839891",
		doi: "https://doi.org/10.48550/arxiv.2309.08600",
		title: "Sparse Autoencoders Find Highly Interpretable Features",
		publication_year: 2023,
		publication_date: "2023-09-15",
		type: "preprint",
		language: "en",
		authorships: [{
			author_position: "first",
			is_corresponding: true,
			author: { id: "https://openalex.org/A5065535610", display_name: "Author One", orcid: "https://orcid.org/0000-0001" },
			institutions: [{ display_name: "Anthropic" }],
		}],
		primary_location: {
			license: "cc-by",
			source: { id: "https://openalex.org/S4306402512", display_name: "arXiv", issn_l: "2331-8422", type: "repository" },
		},
		best_oa_location: { license: "cc-by", pdf_url: "https://arxiv.org/pdf/2309.08600" },
		open_access: { is_oa: true, oa_status: "green", oa_url: "https://arxiv.org/abs/2309.08600" },
		primary_topic: { display_name: "Machine learning" },
		keywords: [{ display_name: "interpretability" }],
		cited_by_count: 100,
		referenced_works_count: 1,
		referenced_works: ["https://openalex.org/WREF1"],
		counts_by_year: [{ year: 2025, cited_by_count: 30 }],
		abstract_inverted_index: { Sparse: [0], autoencoders: [1], work: [2] },
		...overrides,
	};
}

function author(): Record<string, unknown> {
	return {
		id: "https://openalex.org/A5065535610",
		display_name: "Author One",
		orcid: "https://orcid.org/0000-0001",
		works_count: 12,
		cited_by_count: 345,
		summary_stats: { h_index: 8, i10_index: 6 },
		last_known_institutions: [{ display_name: "Anthropic" }],
		topics: [{ display_name: "Mechanistic interpretability" }],
		counts_by_year: [{ year: 2025, cited_by_count: 20 }],
	};
}

function source(): Record<string, unknown> {
	return {
		id: "https://openalex.org/S4306402512",
		display_name: "arXiv",
		issn_l: "2331-8422",
		issn: ["2331-8422"],
		type: "repository",
		works_count: 2000000,
		cited_by_count: 30000000,
		summary_stats: { h_index: 600, i10_index: 90000 },
		is_oa: true,
		homepage_url: "https://arxiv.org/",
		counts_by_year: [{ year: 2025, works_count: 100000 }],
	};
}

test("science database tool exposes exact literature parity names for OpenAlex and arXiv", async () => {
	const seen: string[] = [];
	globalThis.fetch = async (input) => {
		const url = new URL(String(input));
		seen.push(url.toString());
		if (url.origin === "https://api.openalex.org") {
			if (url.pathname === "/works/W4386839891") return jsonResponse(work());
			if (url.pathname === "/authors/A5065535610") return jsonResponse(author());
			if (url.pathname === "/sources/S4306402512") return jsonResponse(source());
			if (url.pathname === "/works" && url.searchParams.get("search") === "sparse autoencoders") {
				assert.equal(url.searchParams.get("filter"), "publication_year:2023-2024,open_access.is_oa:true");
				return jsonResponse({ meta: { count: 1 }, results: [work()] });
			}
			if (url.pathname === "/works" && url.searchParams.get("filter") === "cites:W4386839891") {
				return jsonResponse({ meta: { count: 1 }, results: [work({ id: "https://openalex.org/WCITER", title: "Citing work" })] });
			}
			if (url.pathname === "/works" && url.searchParams.get("filter") === "openalex:WREF1") {
				return jsonResponse({ meta: { count: 1 }, results: [work({ id: "https://openalex.org/WREF1", title: "Reference work" })] });
			}
			if (url.pathname === "/authors" && url.searchParams.get("search") === "Author One") {
				return jsonResponse({ meta: { count: 1 }, results: [author()] });
			}
			if (url.pathname === "/works" && url.searchParams.get("filter") === "author.id:A5065535610") {
				return jsonResponse({ meta: { count: 1 }, results: [work()] });
			}
		}
		if (url.origin === "https://export.arxiv.org") {
			assert.equal(url.searchParams.has("search_query"), false);
			if (url.searchParams.get("id_list") === "2309.08600,2309.08600v1") {
				return atomResponse(arxivEntry("2309.08600v1"), 1, 0);
			}
			if (url.searchParams.get("id_list") === "2309.08600") {
				return atomResponse(arxivEntry(), 1, 0);
			}
		}
		throw new Error(`unexpected URL ${url.toString()}`);
	};

	const tool = registerTools().get("feynman_science_database_search");
	assert.ok(tool);

	const searchWorks = await tool.execute("openalex-search-works", {
		source: "openalex",
		query: "openalex_search_works:sparse autoencoders year_from=2023 year_to=2024 open_access_only=true max_records=5",
	});
	const getWork = await tool.execute("openalex-get-work", { source: "openalex", query: "openalex_get_work:W4386839891" });
	const citations = await tool.execute("openalex-citations", { source: "openalex", query: "openalex_citations:W4386839891 max_records=2" });
	const references = await tool.execute("openalex-references", { source: "openalex", query: "openalex_references:W4386839891 max_records=2" });
	const searchAuthors = await tool.execute("openalex-search-authors", { source: "openalex", query: "openalex_search_authors:Author One" });
	const getAuthor = await tool.execute("openalex-get-author", { source: "openalex", query: "openalex_get_author:A5065535610 works_sample=1" });
	const venueInfo = await tool.execute("openalex-venue-info", { source: "openalex", query: "openalex_venue_info:S4306402512" });
	const arxivBareId = await tool.execute("arxiv-bare-id", { source: "arxiv", query: "https://arxiv.org/abs/2309.08600" });
	const arxivGet = await tool.execute("arxiv-get-papers", { source: "arxiv", query: "arxiv_get_papers:2309.08600,2309.08600v1" });

	const searchDetails = searchWorks.details as { mode: string; records: Array<{ openalex_id: string; source: { source_id: string } }> };
	const workDetails = getWork.details as { mode: string; abstract: string; referenced_works: string[] };
	const citationDetails = citations.details as { mode: string; records: Array<{ openalex_id: string }> };
	const referenceDetails = references.details as { mode: string; reference_ids: string[]; records: Array<{ openalex_id: string }> };
	const authorSearchDetails = searchAuthors.details as { mode: string; records: Array<{ author_id: string; h_index: number }> };
	const authorDetails = getAuthor.details as { mode: string; top_works: Array<{ openalex_id: string }> };
	const venueDetails = venueInfo.details as { mode: string; source_id: string; records: Array<{ display_name: string }> };
	const arxivBareIdDetails = arxivBareId.details as { mode: string; records: Array<{ arxiv_id: string; version: number; doi: string; abstract: string }> };
	const arxivGetDetails = arxivGet.details as { mode: string; duplicates: Array<Record<string, unknown>>; n_found: number; records: Array<{ arxiv_id: string }> };

	assert.equal(searchDetails.mode, "openalex_search_works");
	assert.equal(searchDetails.records[0]?.openalex_id, "W4386839891");
	assert.equal(searchDetails.records[0]?.source.source_id, "S4306402512");
	assert.equal(workDetails.abstract, "Sparse autoencoders work");
	assert.deepEqual(workDetails.referenced_works, ["WREF1"]);
	assert.equal(citationDetails.records[0]?.openalex_id, "WCITER");
	assert.deepEqual(referenceDetails.reference_ids, ["WREF1"]);
	assert.equal(referenceDetails.records[0]?.openalex_id, "WREF1");
	assert.equal(authorSearchDetails.records[0]?.author_id, "A5065535610");
	assert.equal(authorSearchDetails.records[0]?.h_index, 8);
	assert.equal(authorDetails.top_works[0]?.openalex_id, "W4386839891");
	assert.equal(venueDetails.source_id, "S4306402512");
	assert.equal(venueDetails.records[0]?.display_name, "arXiv");
	assert.equal(arxivBareIdDetails.mode, "arxiv_get_papers");
	assert.equal(arxivBareIdDetails.records[0]?.arxiv_id, "2309.08600");
	assert.equal(arxivBareIdDetails.records[0]?.version, 1);
	assert.equal(arxivBareIdDetails.records[0]?.abstract, "Sparse autoencoders reveal features.");
	assert.equal(arxivGetDetails.n_found, 1);
	assert.deepEqual(arxivGetDetails.duplicates, [{ requested: "2309.08600v1", resolved_as: "2309.08600" }]);
	assert.ok(seen.some((url) => url.includes("openalex_search_works")) === false);
});

for (const versions of [[2, 1], [1, 2], [2, 1, 2]]) {
	test(`arxiv batch lookup preserves latest and exact versions with feed order ${versions.join(",")}`, async () => {
		globalThis.fetch = async (input) => {
			const url = new URL(String(input));
			assert.equal(url.searchParams.get("id_list"), "2309.08600,2309.08600v1,2309.08600v2");
			return atomResponse(versions.map((version) => arxivEntry(`2309.08600v${version}`)).join(""), versions.length);
		};

		const tool = registerTools().get("feynman_science_database_search");
		assert.ok(tool);
		const result = await tool.execute("arxiv-versions", {
			source: "arxiv",
			query: "2309.08600,2309.08600v1,2309.08600v2",
		});
		const details = result.details as { records: Array<{ id_versioned: string }>; duplicates: unknown[]; not_found: string[] };
		assert.deepEqual(details.records.map((row) => row.id_versioned), ["2309.08600v2", "2309.08600v1"]);
		assert.deepEqual(details.duplicates, [{ requested: "2309.08600v2", resolved_as: "2309.08600" }]);
		assert.deepEqual(details.not_found, []);
	});
}

test("arxiv batch lookup reports a missing exact version without substituting another version", async () => {
	globalThis.fetch = async () => atomResponse(arxivEntry("2309.08600v2"));
	const tool = registerTools().get("feynman_science_database_search");
	assert.ok(tool);
	const result = await tool.execute("arxiv-missing-version", { source: "arxiv", query: "2309.08600v1,2309.08600" });
	const details = result.details as { records: Array<{ id_versioned: string }>; duplicates: unknown[]; not_found: string[] };
	assert.deepEqual(details.not_found, ["2309.08600v1"]);
	assert.deepEqual(details.records.map((row) => row.id_versioned), ["2309.08600v2"]);
	assert.deepEqual(details.duplicates, []);
});

test("a topic sent to the arxiv source is searched with OpenAlex instead", async () => {
	const requests: string[] = [];
	globalThis.fetch = async (input) => {
		const url = String(input);
		requests.push(url);
		if (url.startsWith("https://api.openalex.org/works")) {
			return new Response(JSON.stringify({ meta: { count: 1 }, results: [{ id: "https://openalex.org/W1", display_name: "Sparse autoencoders", publication_year: 2024 }] }), { headers: { "content-type": "application/json" } });
		}
		throw new Error(`unexpected URL ${url}`);
	};
	const tool = registerTools().get("feynman_science_database_search")!;
	const result = await tool.execute("arxiv-topic", { source: "arxiv", query: "sparse autoencoders interpretability" });
	const details = result.details as { fallbackNote?: string; source?: string };
	assert.match(String(details.fallbackNote), /consulta artigos por ID.*OpenAlex/);
	assert.equal(details.source, "openalex");
	assert.ok(new URL(requests[0]!).searchParams.get("search.semantic")?.includes("sparse autoencoders"));
	assert.ok(!requests.some((url) => url.includes("arxiv.org")));
	await assert.rejects(
		tool.execute("arxiv-search-command", { source: "arxiv", query: "arxiv_search:sparse autoencoders category=cs.LG" }),
		/A busca por tema no arXiv foi removida/,
	);
});

test("arXiv ID lookups come from Semantic Scholar when arXiv is down", async () => {
	const requests: string[] = [];
	globalThis.fetch = async (input) => {
		const url = String(input);
		requests.push(url);
		if (url.includes("export.arxiv.org")) return new Response("busy", { status: 503, statusText: "Service Unavailable" });
		if (url.startsWith("https://api.semanticscholar.org/graph/v1/paper/ARXIV:2309.08600")) {
			return new Response(JSON.stringify({ paperId: "p1", title: "Sparse Autoencoders Find Interpretable Features", year: 2023, externalIds: { ArXiv: "2309.08600" } }), { headers: { "content-type": "application/json" } });
		}
		throw new Error(`unexpected URL ${url}`);
	};
	const tool = registerTools().get("feynman_science_database_search")!;
	const result = await tool.execute("arxiv-down", { source: "arxiv", query: "2309.08600v2" });
	const details = result.details as { fallbackNote?: string; results: Array<{ title?: string; arxivId?: string }> };
	assert.match(String(details.fallbackNote), /O arXiv estava indisponível \(.*503.*\)\. Estes registros vêm do Semantic Scholar/);
	assert.equal(details.results[0]?.title, "Sparse Autoencoders Find Interpretable Features");
	assert.equal(details.results[0]?.arxivId, "2309.08600");
});

test("arxiv source never expands external XML entities from the feed", async () => {
	globalThis.fetch = async () => new Response(`<?xml version="1.0"?>
<!DOCTYPE feed [<!ENTITY local_file SYSTEM "file:///etc/passwd">]>
<feed xmlns="http://www.w3.org/2005/Atom">
	<entry><id>http://arxiv.org/abs/2309.08600v1</id><title>&local_file;</title></entry>
</feed>`, { status: 200, headers: { "content-type": "application/atom+xml" } });
	const tool = registerTools().get("feynman_science_database_search");
	assert.ok(tool);

	const outcome = await tool.execute("arxiv-xxe", { source: "arxiv", query: "2309.08600" }).then(
		(result) => result.content.map((part) => part.text).join("\n"),
		(error: unknown) => String(error),
	);
	assert.doesNotMatch(outcome, /root:/);
});

test("an arXiv DOI OpenAlex does not have is looked up on arXiv", async () => {
	globalThis.fetch = async (input) => {
		const url = String(input);
		if (url.startsWith("https://api.openalex.org/works")) {
			return new Response(JSON.stringify({ meta: { count: 0 }, results: [] }), { headers: { "content-type": "application/json" } });
		}
		if (url.includes("export.arxiv.org")) return atomResponse(arxivEntry("2610.01234v1"));
		throw new Error(`unexpected URL ${url}`);
	};
	const tool = registerTools().get("feynman_science_database_search")!;
	const result = await tool.execute("arxiv-doi", { source: "openalex", query: "10.48550/arXiv.2610.01234" });
	const details = result.details as { fallbackNote?: string; source?: string; records: Array<{ arxiv_id?: string }> };
	assert.match(String(details.fallbackNote), /O OpenAlex ainda não tem registro deste DOI do arXiv.*arXiv/);
	assert.equal(details.source, "arxiv");
	assert.equal(details.records[0]?.arxiv_id, "2610.01234");
});

test("arXiv API syntax is reduced to search words before the OpenAlex fallback", async () => {
	const { arxivTopicText } = await import("../extensions/research-tools/science-database-arxiv.js");
	assert.equal(arxivTopicText("search_query=all:privacy-preserving genomic analysis&max_results=20"), "privacy-preserving genomic analysis");
	assert.equal(arxivTopicText("search_query_all:mechanistic interpretability AND submittedDate:[2024 TO 2026]"), "mechanistic interpretability");
	assert.equal(arxivTopicText("diffusion protein design RFdiffusion"), "diffusion protein design RFdiffusion");
});

test("arXiv ID lookups retry transient 429s twice before falling back", async (t) => {
	const { setArxivRetryDelayForTests } = await import("../extensions/research-tools/science-database-arxiv.js");
	setArxivRetryDelayForTests(0);
	t.after(() => setArxivRetryDelayForTests(undefined));
	let attempts = 0;
	let userAgent = "";
	globalThis.fetch = async (input, init) => {
		const url = String(input);
		if (url.includes("export.arxiv.org")) {
			attempts += 1;
			userAgent = (init?.headers as Record<string, string> | undefined)?.["user-agent"] ?? "";
			if (attempts < 3) return new Response("rate limited", { status: 429, statusText: "Too Many Requests", headers: { "retry-after": "0" } });
			return atomResponse(arxivEntry("2309.08600v1"));
		}
		throw new Error(`unexpected URL ${url}`);
	};
	const tool = registerTools().get("feynman_science_database_search")!;
	const result = await tool.execute("arxiv-429-retry", { source: "arxiv", query: "2309.08600" });
	const details = result.details as { records: Array<{ arxiv_id?: string }> };
	assert.equal(attempts, 3);
	assert.match(userAgent, /feynman-science-database-search/);
	assert.equal(details.records[0]?.arxiv_id, "2309.08600");
});

test("arXiv ID lookups fall back to OpenAlex when both arXiv and Semantic Scholar return 429", async (t) => {
	const { setArxivRetryDelayForTests } = await import("../extensions/research-tools/science-database-arxiv.js");
	setArxivRetryDelayForTests(0);
	t.after(() => setArxivRetryDelayForTests(undefined));
	globalThis.fetch = async (input) => {
		const url = String(input);
		if (url.includes("export.arxiv.org")) return new Response("rate limited", { status: 429, statusText: "Too Many Requests", headers: { "retry-after": "0" } });
		if (url.includes("api.semanticscholar.org")) return new Response("rate limited", { status: 429, statusText: "Too Many Requests", headers: { "retry-after": "0" } });
		if (url.startsWith("https://api.openalex.org/works")) {
			return jsonResponse({ meta: { count: 1 }, results: [work()] });
		}
		throw new Error(`unexpected URL ${url}`);
	};
	const tool = registerTools().get("feynman_science_database_search")!;
	const result = await tool.execute("arxiv-s2-429-oa", { source: "arxiv", query: "2309.08600" });
	const details = result.details as { fallbackNote?: string; source?: string; results: Array<{ title?: string }> };
	assert.match(String(details.fallbackNote), /O arXiv e o Semantic Scholar estavam indisponíveis.*OpenAlex/);
	assert.equal(details.source, "openalex");
	assert.equal(details.results[0]?.title, "Sparse Autoencoders Find Highly Interpretable Features");
});
