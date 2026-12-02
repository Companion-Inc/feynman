import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { extractReleaseNotes, normalizeReleaseVersion } from "../scripts/lib/release-notes.mjs";

test("normalizeReleaseVersion accepts bare and v-prefixed versions", () => {
	assert.equal(normalizeReleaseVersion("0.2.34"), "v0.2.34");
	assert.equal(normalizeReleaseVersion("v0.2.34"), "v0.2.34");
});

test("extractReleaseNotes returns only the requested release section", () => {
	const source = [
		"# Releases",
		"",
		"## v0.2.35 - 2026-04-19",
		"",
		"- Future change.",
		"",
		"## v0.2.34 - 2026-04-18",
		"",
		"- Fixed deepresearch.",
		"- Added release notes.",
		"",
		"## v0.2.33 - 2026-04-18",
		"",
		"- Previous change.",
	].join("\n");

	assert.equal(
		extractReleaseNotes(source, "0.2.34"),
		["## v0.2.34 - 2026-04-18", "", "- Fixed deepresearch.", "- Added release notes."].join("\n"),
	);
});

test("extractReleaseNotes returns empty string for missing versions", () => {
	assert.equal(extractReleaseNotes("## v0.2.33\n\n- Existing.", "0.2.34"), "");
});

test("release-note extraction fails closed when the version section is missing", () => {
	const result = spawnSync(
		process.execPath,
		["scripts/extract-release-notes.mjs", "99.99.99"],
		{ cwd: process.cwd(), encoding: "utf8" },
	);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /RELEASES\.md has no section for v99\.99\.99/);
});

test("website package-stack docs match package.json runtime versions", () => {
	const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
		version: string;
		dependencies: Record<string, string>;
		peerDependencies: Record<string, string>;
	};
	const stackDoc = readFileSync("website/src/content/docs/reference/package-stack.md", "utf8");
	const expected = [
		`Feynman ${pkg.version}`,
		`Pi ${pkg.peerDependencies["@earendil-works/pi-coding-agent"]}`,
		`pi-subagents ${pkg.dependencies["pi-subagents"]}`,
		`pi-web-access ${pkg.dependencies["pi-web-access"]}`,
		`pi-docparser ${pkg.dependencies["pi-docparser"]}`,
		`pi-btw ${pkg.dependencies["pi-btw"]}`,
		`Alpha Hub ${pkg.dependencies["@companion-ai/alpha-hub"]}`,
	];
	for (const snippet of expected) {
		assert.ok(stackDoc.includes(snippet), `package-stack.md is missing "${snippet}"`);
	}
});

test("RELEASES.md and website release notes list the same latest release headings", () => {
	const headings = (filePath: string) =>
		readFileSync(filePath, "utf8")
			.split(/\r?\n/)
			.filter((line) => /^## (?:Unreleased|v\d+\.\d+\.\d+)/.test(line))
			.slice(0, 10);
	assert.deepEqual(
		headings("website/src/content/docs/reference/releases.md"),
		headings("RELEASES.md"),
	);
});
