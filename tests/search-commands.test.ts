import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { printSearchStatus, setSearchProvider } from "../src/search/commands.js";
import {
	getPiWebAccessStatus,
	getPiWebSearchConfigPath,
	loadPiWebAccessConfig,
	savePiWebAccessConfig,
} from "../src/pi/web-access.js";

function captureConsoleLog(fn: () => void): string[] {
	const lines: string[] = [];
	const original = console.log;
	console.log = (...args: unknown[]) => {
		lines.push(args.map((arg) => String(arg)).join(" "));
	};
	try {
		fn();
	} finally {
		console.log = original;
	}
	return lines;
}

function stripAnsi(line: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI strip
	return line.replace(/\x1b\[[0-9;]*m/g, "");
}

test("printSearchStatus marks config path and prints setup hint when web-search.json is missing", () => {
	const root = mkdtempSync(join(tmpdir(), "feynman-search-cmds-"));
	const configPath = getPiWebSearchConfigPath(root);
	const status = getPiWebAccessStatus(loadPiWebAccessConfig(configPath), configPath);

	const output = captureConsoleLog(() => printSearchStatus(status)).map(stripAnsi);

	const configLine = output.find((line) => line.includes("Arquivo de configuração:"));
	assert.ok(configLine, "expected configuration path line");
	assert.ok(configLine!.includes("(ainda não criado)"), `expected '(ainda não criado)' marker, got: ${configLine}`);
	assert.ok(
		output.some((line) => line.toLowerCase().includes("feynman search set")),
		"expected a hint referencing `feynman search set`",
	);
	assert.ok(
		output.some((line) => line.includes("Uso do Gemini no navegador como alternativa: desativado")),
		"expected Gemini browser fallback to be disabled by default",
	);
});

test("printSearchStatus omits marker and hint when web-search.json exists", () => {
	const root = mkdtempSync(join(tmpdir(), "feynman-search-cmds-"));
	const configPath = getPiWebSearchConfigPath(root);
	savePiWebAccessConfig({ provider: "auto", searchProvider: "auto" }, configPath);
	const status = getPiWebAccessStatus(loadPiWebAccessConfig(configPath), configPath);

	const output = captureConsoleLog(() => printSearchStatus(status)).map(stripAnsi);

	const configLine = output.find((line) => line.includes("Arquivo de configuração:"));
	assert.ok(configLine, "expected configuration path line");
	assert.ok(!configLine!.includes("(ainda não criado)"), `did not expect '(ainda não criado)' marker: ${configLine}`);
	assert.ok(
		!output.some((line) => line.toLowerCase().includes("feynman search set")),
		"did not expect a setup hint when config exists",
	);
});

test("setSearchProvider rejects removed built-ins unless defined under customSearchProviders", () => {
	const root = mkdtempSync(join(tmpdir(), "feynman-search-custom-"));
	const configPath = getPiWebSearchConfigPath(root);

	assert.throws(() => setSearchProvider("serper", undefined, configPath), /Uso: feynman search set/);

	savePiWebAccessConfig({
		customSearchProviders: {
			serper: { url: "https://google.serper.dev/search", method: "POST", results: "organic", fields: { title: "title", url: "link" } },
		},
	}, configPath);

	assert.throws(() => setSearchProvider("serper", "secret-key", configPath), /não aceita chave de API/);

	const output = captureConsoleLog(() => setSearchProvider("serper", undefined, configPath));
	assert.ok(output.some((line) => line.includes("Provedor de busca na web definido como serper.")));
	assert.equal(loadPiWebAccessConfig(configPath).searchProvider, "serper");
});
