import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ERROR_HINTS: Array<[RegExp, (provider: string) => string]> = [
	[/model_not_supported|requested model is not supported|does not have access to model|not available to new users|does not support tools/i, (p) => `Your ${p} account can't use this model. Pick another with /model (or \`feynman model set\`).`],
	[/\b402\b|credit|billing|balance is insufficient|payment required/i, (p) => `Your ${p} account is out of credits. Add credits, or switch provider with /model.`],
	[/request too large.{0,200}tokens per min/is, (p) => `This request is bigger than your ${p} account's tokens-per-minute limit, so retrying won't help. Raise the limit with ${p}, or switch model with /model.`],
	[/\b429\b|quota|rate.?limit|usage limit|resource.?exhausted|capacity|too many requests/i, (p) => `${p} is rate-limiting this account or its quota is used up. Wait and retry, or switch model with /model.`],
	[/\b40[13]\b|invalid.{0,20}(api.?key|x-api-key|token)|authentication|unauthori[sz]ed|invalid_grant|refresh token/i, (p) => `${p} rejected your credentials. Run \`feynman model login ${p}\` again, or check the API key you set.`],
	[/\b404\b|not found/i, (p) => `${p} has no such model or endpoint. Check the model id with /model, and the provider's baseUrl if you set one in models.json.`],
	[/thinking\.type\.(disabled|enabled).{0,40}not supported/i, (p) => `This ${p} model requires adaptive thinking. Raise /thinking to low or higher, or update the model entry in models.json.`],
	[/invalid effort level/i, (p) => `${p} rejected the requested thinking effort level (your organization may cap it). Lower /thinking and retry.`],
	[/invalid signature in thinking block/i, (p) => `${p} rejected a previous turn's thinking signature. Start a new session (/new) or switch back to the original model with /model.`],
	[/tool_choice.{0,60}not supported/i, (p) => `This ${p} model does not support forced tool_choice. Retry with automatic tool selection or switch model with /model.`],
	[/refused to complete the request|stop_reason.{0,5}refusal/i, () => "The model declined this request. Rephrase it, or try another model with /model."],
	[/\b50[0-4]\b|overloaded|high demand|unavailable|timed out|timeout|terminated|connection error|fetch failed|ECONNRESET/i, (p) => `${p} failed or timed out; this is usually temporary. Retry, or switch model with /model.`],
];

export function modelErrorHint(provider: string, error: string): string | undefined {
	return ERROR_HINTS.find(([pattern]) => pattern.test(error))?.[1](provider);
}

export function registerModelErrorHint(pi: ExtensionAPI): void {
	let lastError: AssistantMessage | undefined;
	pi.on("message_end", (event) => {
		if (event.message.role === "assistant") lastError = event.message.stopReason === "error" ? event.message : undefined;
	});
	pi.on("agent_settled", (event, ctx) => {
		const message = lastError;
		lastError = undefined;
		if (!message || event.aborted || !ctx.hasUI) return;
		const hint = modelErrorHint(message.provider, message.errorMessage ?? "");
		ctx.ui.notify(
			`${hint ?? `${message.provider} returned an error.`} If this looks like a Feynman bug, report it at https://github.com/Companion-Inc/feynman/issues (Pi's /bug goes to Pi's developers).`,
			"warning",
		);
	});
}
