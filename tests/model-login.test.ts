import test from "node:test";
import assert from "node:assert/strict";

import { describeOAuthLoginFailure } from "../src/model/commands.js";
import { authMessage } from "../src/model/auth-messages.js";

test("Pi login prompts use Brazilian Portuguese and preserve unknown provider instructions", () => {
	assert.equal(authMessage("Enter Google Cloud API key"), "Informe a chave de API para Google Cloud");
	assert.equal(authMessage("Browser login (default)"), "Entrar pelo navegador (padrão)");
	assert.match(authMessage("Complete login in your browser, or paste the authorization code / redirect URL here:"), /código de autorização/);
	const custom = "Visit https://example.org/login?code=1234 to continue";
	assert.equal(authMessage(custom), custom);
});

test("a rejected ChatGPT sign-in says how to retry", () => {
	const error = describeOAuthLoginFailure("openai", new Error('OpenAI OAuth token request failed (400): {\n  "error": "invalid_grant"\n}')) as Error;
	assert.match(error.message, /invalid_grant/);
	assert.match(error.message, /janela anônima/);
	assert.match(error.message, /feynman model login openai`/);
	assert.match(error.message, /feynman model login openai-codex/);
});

test("a rejected sign-in for another provider names that provider; other errors pass through", () => {
	const rejected = describeOAuthLoginFailure("anthropic", new Error("Token exchange failed: invalid_grant")) as Error;
	assert.match(rejected.message, /feynman model login anthropic`/);
	assert.doesNotMatch(rejected.message, /openai-codex/);
	const other = new Error("Login cancelled");
	assert.equal(describeOAuthLoginFailure("openai", other), other);
});

test("a sign-in whose browser callback carried no code says how to retry", () => {
	const error = describeOAuthLoginFailure("openai", new Error("Missing authorization code")) as Error;
	assert.match(error.message, /Missing authorization code/);
	assert.match(error.message, /janela anônima/);
	assert.match(error.message, /feynman model login openai-codex/);
});
