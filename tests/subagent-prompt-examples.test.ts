import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const repoRoot = join(import.meta.dirname, "..");
const scannedDirs = ["prompts", "skills", ".feynman", "website/src/content/docs"];

// pi-subagents' own validator for structured parallel `tasks` items. Models copy the
// runs.all examples in our prompts into `subagent {tasks: [...]}`, so every example item
// (minus its runs.all `key`) must pass this validator.
const piSubagentsDir = join(dirname(createRequire(import.meta.url).resolve("pi-subagents")), "..");
const { buildStructuredWorkflowScript } = (await import(
	pathToFileURL(join(piSubagentsDir, "src/workflows/structured-workflow-scripts.js")).href
)) as { buildStructuredWorkflowScript: (kind: "tasks", steps: unknown[]) => string };
const { coreFronts } = (await import(
	pathToFileURL(join(piSubagentsDir, "src/extension/core-tools.js")).href
)) as {
	coreFronts: () => Array<{
		name: string;
		parameters: { properties?: Record<string, unknown> };
		call: (params: Record<string, unknown>) => unknown;
	}>;
};

function markdownFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return markdownFiles(path);
		return /\.mdx?$/.test(name) ? [path] : [];
	});
}

function arrayLiteralAfter(text: string, start: number): string {
	let depth = 0;
	let quote: string | undefined;
	for (let index = start; index < text.length; index += 1) {
		const char = text[index];
		if (quote) {
			if (char === "\\") index += 1;
			else if (char === quote) quote = undefined;
			continue;
		}
		if (char === '"' || char === "'" || char === "`") quote = char;
		else if (char === "[") depth += 1;
		else if (char === "]" && --depth === 0) return text.slice(start, index + 1);
	}
	throw new Error(`unterminated array literal at offset ${start}`);
}

function exampleItemLists(markdown: string): { label: string; items: unknown[] }[] {
	const lists: { label: string; items: unknown[] }[] = [];
	const text = [...markdown.matchAll(/```(?:js|javascript|ts|json)\n([\s\S]*?)```/g)].map((block) => block[1]).join("\n");
	for (const match of text.matchAll(/runs\.all\(\s*\[|"?tasks"?\s*:\s*\[/g)) {
		const literal = arrayLiteralAfter(text, match.index + match[0].length - 1);
		const items = new Function(`return ${literal};`)() as unknown[];
		const isRunsAll = match[0].startsWith("runs.all");
		lists.push({
			label: isRunsAll ? "runs.all" : "tasks",
			items: isRunsAll
				? items.map((item) => {
						const { key: _key, ...rest } = item as Record<string, unknown>;
						return rest;
					})
				: items,
		});
	}
	return lists;
}

test("prompt subagent examples only use fields pi-subagents accepts on parallel items", () => {
	const scanned: string[] = [];
	const failures: string[] = [];
	for (const dir of scannedDirs) {
		for (const file of markdownFiles(join(repoRoot, dir))) {
			const lists = exampleItemLists(readFileSync(file, "utf8"));
			if (lists.length > 0) scanned.push(relative(repoRoot, file));
			for (const { label, items } of lists) {
				try {
					buildStructuredWorkflowScript("tasks", items);
				} catch (error) {
					failures.push(`${relative(repoRoot, file)} (${label}): ${(error as Error).message}`);
				}
			}
		}
	}
	assert.ok(scanned.includes("prompts/deepresearch.md"), `deepresearch example not scanned: ${scanned.join(", ")}`);
	assert.ok(scanned.includes("prompts/summarize.md"), `summarize example not scanned: ${scanned.join(", ")}`);
	assert.ok(scanned.includes("prompts/lit.md"), `lit example not scanned: ${scanned.join(", ")}`);
	assert.deepEqual(failures, []);
});

test("prompt and doc subagent tool examples match pi-subagents 0.91+ tool schemas", () => {
	const fronts = new Map(coreFronts().map((front) => [front.name, front]));
	const subagentFront = fronts.get("subagent");
	const workflowFront = fronts.get("subagent_workflow");
	assert.ok(subagentFront, "subagent tool front missing from pi-subagents");
	assert.ok(workflowFront, "subagent_workflow tool front missing from pi-subagents");
	const subagentKeys = new Set(Object.keys(subagentFront.parameters.properties ?? {}));
	const workflowKeys = new Set(Object.keys(workflowFront.parameters.properties ?? {}));

	const checkedWorkflowFiles = new Set<string>();
	const checkedLaunchFiles = new Set<string>();
	const failures: string[] = [];

	const validateJsonCall = (
		rel: string,
		raw: string,
		toolName: "subagent" | "subagent_workflow",
		allowedKeys: ReadonlySet<string>,
		front: { call: (params: Record<string, unknown>) => unknown },
	) => {
		try {
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			const unknown = Object.keys(parsed).filter((key) => !allowedKeys.has(key));
			if (unknown.length > 0) {
				failures.push(`${rel} (${toolName}): unsupported top-level key(s) ${unknown.join(", ")}`);
				return;
			}
			front.call(parsed);
		} catch (error) {
			failures.push(`${rel} (${toolName}): ${(error as Error).message}`);
		}
	};

	const legacyPatterns: Array<[string, RegExp]> = [
		["removed bg_wait tool", /\bbg_wait\b/],
		["removed subagent workflow: true", /\bworkflow:\s*true\b/],
		["removed subagent({ workflow: ... })", /subagent\(\s*\{\s*workflow\s*:/],
		["removed workflow path key", /"?workflow"?\s*:\s*"\.\/outputs\/\.plans\//],
	];

	for (const dir of scannedDirs) {
		for (const file of markdownFiles(join(repoRoot, dir))) {
			const rel = relative(repoRoot, file);
			if (rel === "website/src/content/docs/reference/releases.md") continue;
			const content = readFileSync(file, "utf8");
			for (const [label, pattern] of legacyPatterns) {
				if (pattern.test(content)) failures.push(`${rel}: contains ${label}`);
			}
			for (const match of content.matchAll(/```json\n([\s\S]*?)```/g)) {
				const raw = match[1]!.trim();
				if (raw.includes("-workflow.js")) {
					checkedWorkflowFiles.add(rel);
					validateJsonCall(rel, raw, "subagent_workflow", workflowKeys, workflowFront);
				} else if (raw.includes('"agent"')) {
					checkedLaunchFiles.add(rel);
					validateJsonCall(rel, raw, "subagent", subagentKeys, subagentFront);
				}
			}
			for (const match of content.matchAll(/`(\{[^`\n]*-workflow\.js[^`\n]*\})`/g)) {
				checkedWorkflowFiles.add(rel);
				validateJsonCall(rel, match[1]!, "subagent_workflow", workflowKeys, workflowFront);
			}
		}
	}

	assert.ok(checkedWorkflowFiles.has("prompts/deepresearch.md"), "deepresearch subagent_workflow example not checked");
	assert.ok(checkedWorkflowFiles.has("prompts/lit.md"), "lit subagent_workflow example not checked");
	assert.ok(checkedWorkflowFiles.has("prompts/summarize.md"), "summarize subagent_workflow example not checked");
	assert.ok(checkedWorkflowFiles.has("website/src/content/docs/reference/slash-commands.md"), "slash-commands subagent_workflow example not checked");
	assert.ok(checkedLaunchFiles.has("prompts/deepresearch.md"), "deepresearch subagent example not checked");
	assert.deepEqual(failures, []);
});
