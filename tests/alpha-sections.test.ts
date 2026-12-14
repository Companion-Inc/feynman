import assert from "node:assert/strict";
import test from "node:test";

import { extractPaperSections } from "../extensions/research-tools/alpha-sections.js";

test("extractPaperSections selects canonical sections from object content", () => {
	const content = {
		Abstract: "This paper introduces a benchmark.",
		Methods: "We train a transformer with synthetic data.",
		Results: "The method improves accuracy by 6 points.",
	};

	const result = extractPaperSections(content, undefined, ["abstract", "methodology", "results"]);

	assert.deepEqual(result.requested, ["abstract", "methodology", "results"]);
	assert.deepEqual(result.selected, {
		abstract: "This paper introduces a benchmark.",
		methodology: "We train a transformer with synthetic data.",
		results: "The method improves accuracy by 6 points.",
	});
	assert.deepEqual(result.missing, []);
});

test("extractPaperSections supports nested sections object", () => {
	const content = {
		title: "Paper",
		sections: {
			"Experimental Setup": "Three datasets and two baselines.",
			Discussion: "Error analysis indicates domain shift.",
		},
	};

	const result = extractPaperSections(content, "experiments");

	assert.deepEqual(result.requested, ["experiments"]);
	assert.deepEqual(result.selected, {
		experiments: "Three datasets and two baselines.",
	});
	assert.deepEqual(result.missing, []);
});

test("extractPaperSections parses heading-based sections from text content", () => {
	const content = [
		"# Abstract",
		"A concise summary.",
		"",
		"## Introduction",
		"Intro paragraph.",
		"",
		"## 3 Results",
		"Result paragraph.",
	].join("\n");

	const result = extractPaperSections(content, undefined, ["abstract", "results", "limitations"]);

	assert.deepEqual(result.requested, ["abstract", "results", "limitations"]);
	assert.deepEqual(result.selected, {
		abstract: "A concise summary.",
		results: "Result paragraph.",
	});
	assert.deepEqual(result.missing, ["limitations"]);
});

test("extractPaperSections keeps Markdown subsections and wrapped evidence until the next section", () => {
	const results = [
		"### 3.1 Retrieval benchmark",
		"We compared two index sizes",
		"on the same held-out corpus.",
		"",
		"#### Per-language measurements",
		"The larger index recovered 92 documents.",
		"```text",
		"## Discussion",
		"```",
		"",
		"### Performance",
		"Latency fell by five milliseconds.",
		"### Runtime",
		"The smaller index ran on one core.",
	].join("\n");
	const content = ["## 3 Results", results, "## References (selected)", "An unrelated bibliography entry."].join("\n");

	const result = extractPaperSections(content, "results");
	assert.deepEqual(result.selected, { results });
	assert.deepEqual(result.missing, []);
});

test("extractPaperSections still separates unmarked paper headings", () => {
	const content = "3 Results\nThe model recovered 92 documents.\n4 References\nSome other entry.";
	assert.deepEqual(extractPaperSections(content, "results").selected, { results: "The model recovered 92 documents." });
});

test("extractPaperSections separates unmarked peer sections after a Markdown heading", () => {
	for (const heading of ["Discussion", "4 Discussion"]) {
		const content = ["## 3 Results", "We retrieved 92 documents.", heading, "The index took longer to build."].join("\n");
		assert.deepEqual(extractPaperSections(content, undefined, ["results", "discussion"]).selected, {
			results: "We retrieved 92 documents.",
			discussion: "The index took longer to build.",
		});
	}
	const content = "## Results\nWe retrieved 92 documents.\n4 References\nSome other entry.";
	assert.deepEqual(extractPaperSections(content, "results").selected, { results: "We retrieved 92 documents." });
});

test("extractPaperSections preserves ordered lists inside dotted ATX sections", () => {
	const results = [
		"Key findings:",
		"1. Higher recall on long queries",
		"2. Lower latency on short queries",
	].join("\n");
	const content = ["## 3. Results", results, "## 4. Discussion", "Discussion body."].join("\n");

	assert.deepEqual(extractPaperSections(content, "results").selected, { results });
});

test("extractPaperSections ignores unknown section names", () => {
	const result = extractPaperSections({ abstract: "x" }, "not-a-section", ["abstract", "UNKNOWN"]);

	assert.deepEqual(result.requested, ["abstract"]);
	assert.deepEqual(result.selected, { abstract: "x" });
	assert.deepEqual(result.missing, []);
});
