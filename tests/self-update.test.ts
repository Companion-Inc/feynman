import test from "node:test";
import assert from "node:assert/strict";

import { fetchLatestFeynmanVersion, getFeynmanUpgradeLines, isNewerVersion } from "../src/system/self-update.js";

test("release discovery requests the personal package registry", async (t) => {
	const requests: unknown[] = [];
	t.mock.method(globalThis, "fetch", async (url: unknown) => {
		requests.push(url);
		return new Response(JSON.stringify({ version: "0.3.48" }));
	});
	assert.equal(await fetchLatestFeynmanVersion(), "0.3.48");
	assert.deepEqual(requests, ["https://registry.npmjs.org/@companion-ai/feynman/latest"]);
});

test("isNewerVersion compares release versions numerically", () => {
	assert.equal(isNewerVersion("0.2.59", "0.2.58"), true);
	assert.equal(isNewerVersion("0.3.0", "0.2.58"), true);
	assert.equal(isNewerVersion("1.0.0", "0.2.58"), true);
	assert.equal(isNewerVersion("0.2.58", "0.2.58"), false);
	assert.equal(isNewerVersion("0.2.57", "0.2.58"), false);
	assert.equal(isNewerVersion("0.2.10", "0.2.9"), true);
});

test("isNewerVersion rejects non-release version strings", () => {
	assert.equal(isNewerVersion("0.2.59-beta.1", "0.2.58"), false);
	assert.equal(isNewerVersion("latest", "0.2.58"), false);
	assert.equal(isNewerVersion("0.2.59", "unknown"), false);
});

test("getFeynmanUpgradeLines points npm installs at npm", () => {
	const lines = getFeynmanUpgradeLines("0.2.59", "0.2.58", { standaloneBundle: false, platform: "win32" });
	assert.equal(lines[0], "Nova versão do Feynman disponível: 0.2.59 (versão instalada: 0.2.58).");
	assert.equal(lines[1], "Para atualizar o Feynman, execute npm install -g @companion-ai/feynman");
});

test("getFeynmanUpgradeLines points standalone bundles at the installer", () => {
	const windowsLines = getFeynmanUpgradeLines("0.2.59", "0.2.58", { standaloneBundle: true, platform: "win32" });
	assert.equal(windowsLines[1], "Para atualizar o Feynman, execute irm https://feynman.is/install.ps1 | iex");

	const unixLines = getFeynmanUpgradeLines("0.2.59", "0.2.58", { standaloneBundle: true, platform: "darwin" });
	assert.equal(unixLines[1], "Para atualizar o Feynman, execute curl -fsSL https://feynman.is/install | bash");
});
