import test from "node:test";
import assert from "node:assert/strict";

import { modelErrorHint } from "../extensions/research-tools/model-error-hint.js";

test("common provider errors get a cause and a fix", () => {
	const cases: Array<[string, string, RegExp]> = [
		["github-copilot", '400 {"error":{"message":"The requested model is not supported.","code":"model_not_supported"}}', /não pode usar este modelo/],
		["openrouter", "402: This request requires more credits", /sem créditos/],
		["google", '{"error":{"code":429,"message":"You exceeded your current quota"}}', /cota/],
		["anthropic", '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', /feynman model login anthropic/],
		["google", '{"error":{"code":503,"message":"This model is currently experiencing high demand."}}', /temporária/],
		["llmhub", "Request timed out.", /temporária/],
		["e-infra", '404 {"detail":"Not Found"}', /não encontrou o modelo ou o endpoint/],
		["anthropic", "The model refused to complete the request", /recusou a solicitação/],
		["openai", 'OpenAI API error (403): {"message":"Project `proj_x` does not have access to model `gpt-5.6-terra`","code":"model_not_found"}', /não pode usar este modelo/],
		["openai", "Request too large for gpt-4o-mini in project proj_x on tokens per min (TPM): Limit 2700, Requested 6116.", /limite de tokens por minuto/],
		["anthropic", '400 {"error":{"message":"\\"thinking.type.disabled\\" is not supported for this model."}}', /exige raciocínio adaptativo/],
		["anthropic", '400 {"error":{"message":"Invalid effort level for organization"}}', /Reduza o nível com \/thinking/],
		["anthropic", '400 {"error":{"message":"Invalid signature in thinking block"}}', /assinatura de raciocínio/],
		["anthropic", '400 {"error":{"message":"tool_choice: type \\"any\\" is not supported for this model."}}', /tool_choice obrigatório/],
	];
	for (const [provider, error, expected] of cases) assert.match(modelErrorHint(provider, error) ?? "", expected, error);
	assert.equal(modelErrorHint("openai", "Something unexpected"), undefined);
});

test("a provider's sentence names the provider", () => {
	assert.match(modelErrorHint("google", "429 quota") ?? "", /^google /);
});

test("the hint waits until the run settles and skips errors Pi retried past", async () => {
	const { registerModelErrorHint } = await import("../extensions/research-tools/model-error-hint.js");
	const handlers: Record<string, (event: unknown, ctx: unknown) => void> = {};
	registerModelErrorHint({ on: (name: string, handler: (event: unknown, ctx: unknown) => void) => { handlers[name] = handler; } } as never);
	const notes: string[] = [];
	const ctx = { hasUI: true, ui: { notify: (text: string) => notes.push(text) } };
	const failed = { role: "assistant", stopReason: "error", provider: "google", errorMessage: "429 quota" };
	handlers.message_end!({ message: failed }, ctx);
	assert.equal(notes.length, 0);
	handlers.message_end!({ message: { role: "assistant", stopReason: "stop", provider: "google" } }, ctx);
	handlers.agent_settled!({ aborted: false }, ctx);
	assert.equal(notes.length, 0);
	handlers.message_end!({ message: failed }, ctx);
	handlers.agent_settled!({ aborted: false }, ctx);
	assert.equal(notes.length, 1);
	assert.match(notes[0]!, /cota/);
});
