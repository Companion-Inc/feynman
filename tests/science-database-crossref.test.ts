import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { registerScienceDatabaseTools } from "../extensions/research-tools/science-databases.js";

type Notice = { type: string; doi?: string; date?: string; sources: string[] };
type Details = { note?: string; returned: number; totalCount: number; results: Array<{ doi?: string; title?: string; isRetracted?: boolean; updatedBy?: Notice[]; updateTo?: Notice[] }> };

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

async function crossref(query: string, respond: (url: URL, call: number) => Response): Promise<{ details: Details; requests: URL[] }> {
	const requests: URL[] = [];
	globalThis.fetch = async (input) => {
		requests.push(new URL(String(input)));
		return respond(requests.at(-1)!, requests.length);
	};
	let execute: ((id: string, params: Record<string, unknown>) => Promise<{ details: unknown }>) | undefined;
	registerScienceDatabaseTools({ registerTool: (tool: { execute: typeof execute }) => { execute = tool.execute; } } as never);
	const result = await execute!("call", { source: "crossref", query });
	return { details: result.details as Details, requests };
}

const record = (message: Record<string, unknown>) => () => new Response(JSON.stringify({ message }), { status: 200, headers: { "content-type": "application/json" } });
const notice = (type: string, doi: string, source: string) => ({ type, DOI: doi, source, updated: { "date-parts": [[2010, 2, 6]] } });

test("a Crossref DOI query in any form fetches that record", async () => {
	for (const query of ["10.1038/nature14539", "doi: 10.1038/nature14539", "https://doi.org/10.1038/nature14539"]) {
		const { details, requests } = await crossref(query, record({ DOI: "10.1038/nature14539", title: ["Deep learning"] }));
		assert.equal(requests[0]!.pathname, "/works/10.1038%2Fnature14539", query);
		assert.equal(requests[0]!.searchParams.has("query"), false);
		assert.equal(requests[0]!.searchParams.has("select"), false);
		assert.equal(details.returned, 1);
		assert.equal(details.totalCount, 1);
		assert.equal(details.results[0]?.title, "Deep learning");
		for (const field of ["isRetracted", "updatedBy", "updateTo"]) assert.equal(field in details.results[0]!, false, field);
	}
});

test("a DOI copied from a link or a sentence is looked up as the same record", async () => {
	for (const query of ["https://doi.org/10.1016%2FS0140-6736%2897%2911096-0", "10.1016/S0140-6736(97)11096-0.", "doi:10.1016/S0140-6736(97)11096-0;"]) {
		const { requests } = await crossref(query, record({}));
		assert.equal(requests[0]!.pathname, `/works/${encodeURIComponent("10.1016/S0140-6736(97)11096-0")}`, query);
	}
});

test("a Crossref text query still searches and asks for notices", async () => {
	const { requests } = await crossref("deep learning 10.1038 review", record({ items: [] }));
	assert.equal(requests[0]!.pathname, "/works");
	assert.equal(requests[0]!.searchParams.get("query"), "deep learning 10.1038 review");
	assert.match(requests[0]!.searchParams.get("select") ?? "", /,update-to,updated-by$/);
});

test("a retracted paper is marked, with notices merged across sources", async () => {
	const { details } = await crossref("10.1234/paper", record({
		DOI: "10.1234/paper",
		"updated-by": [
			notice("correction", "10.1234/correction", "retraction-watch"),
			notice("retraction", "10.1234/NOTICE", "retraction-watch"),
			notice("retraction", "10.1234/notice", "publisher"),
		],
	}));
	assert.equal(details.results[0]?.isRetracted, true);
	assert.deepEqual(details.results[0]?.updatedBy, [
		{ type: "correction", doi: "10.1234/correction", date: "2010-02-06", sources: ["retraction-watch"] },
		{ type: "retraction", doi: "10.1234/NOTICE", date: "2010-02-06", sources: ["retraction-watch", "publisher"] },
	]);
});

test("corrected papers and retraction notices are not marked retracted", async () => {
	const corrected = await crossref("10.1234/paper", record({ "updated-by": [notice("correction", "10.1234/correction", "publisher")] }));
	assert.equal("isRetracted" in corrected.details.results[0]!, false);
	assert.equal(corrected.details.results[0]?.updatedBy?.length, 1);
	const itself = await crossref("notices", record({ items: [{ "update-to": [notice("retraction", "10.1234/paper", "publisher")] }] }));
	assert.equal("isRetracted" in itself.details.results[0]!, false);
	assert.equal(itself.details.results[0]?.updateTo?.[0]?.doi, "10.1234/paper");
});

test("a DOI that Crossref does not hold returns a note, not an error", async () => {
	const { details } = await crossref("10.48550/arXiv.1706.03762", () => new Response("Resource not found.", { status: 404 }));
	assert.equal(details.returned, 0);
	assert.match(details.note ?? "", /arxiv or openalex/);
});

test("a rate-limited Crossref DOI lookup retries once", async () => {
	const ok = record({ DOI: "10.1234/paper" });
	const { details, requests } = await crossref("10.1234/paper", (_url, call) => (call === 1 ? new Response("", { status: 429, headers: { "retry-after": "1" } }) : ok()));
	assert.equal(requests.length, 2);
	assert.equal(details.returned, 1);
});

test("Crossref DOI parsing handles UTF-8 URLs, empty stripped suffixes, and mixed-case notice types", async () => {
	const utf8 = await crossref("https://doi.org/10.1234%2Fcaf%C3%A9.", record({
		DOI: "10.1234/café",
		"updated-by": [
			notice("Retraction", "10.1234/NOTICE", "publisher"),
			notice("retraction", "10.1234/notice", "retraction-watch"),
		],
	}));
	assert.equal(utf8.requests[0]!.pathname, `/works/${encodeURIComponent("10.1234/café")}`);
	assert.equal(utf8.details.results[0]?.isRetracted, true);
	assert.deepEqual(utf8.details.results[0]?.updatedBy, [
		{ type: "Retraction", doi: "10.1234/NOTICE", date: "2010-02-06", sources: ["publisher", "retraction-watch"] },
	]);

	const emptySuffix = await crossref("10.1038/.", record({ items: [] }));
	assert.equal(emptySuffix.requests[0]!.pathname, "/works");
	assert.equal(emptySuffix.requests[0]!.searchParams.get("query"), "10.1038/.");
});
