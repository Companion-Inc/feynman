import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ERROR_HINTS: Array<[RegExp, (provider: string) => string]> = [
	[/model_not_supported|requested model is not supported|does not have access to model|not available to new users|does not support tools/i, (p) => `Sua conta em ${p} não pode usar este modelo. Escolha outro com /model ou \`feynman model set\`.`],
	[/\b402\b|credit|billing|balance is insufficient|payment required/i, (p) => `Sua conta em ${p} está sem créditos. Adicione créditos ou troque de provedor com /model.`],
	[/request too large.{0,200}tokens per min/is, (p) => `Esta solicitação excede o limite de tokens por minuto da sua conta em ${p}. Antes de tentar de novo, aumente o limite em ${p} ou troque de modelo com /model.`],
	[/\b429\b|quota|rate.?limit|usage limit|resource.?exhausted|capacity|too many requests/i, (p) => `${p} limitou a frequência das solicitações ou a cota da conta acabou. Aguarde e tente novamente ou troque de modelo com /model.`],
	[/\b40[13]\b|invalid.{0,20}(api.?key|x-api-key|token)|authentication|unauthori[sz]ed|invalid_grant|refresh token/i, (p) => `${p} recusou suas credenciais. Execute \`feynman model login ${p}\` novamente ou confira a chave de API configurada.`],
	[/\b404\b|not found/i, (p) => `${p} não encontrou o modelo ou o endpoint. Verifique o ID do modelo com /model e, se tiver definido baseUrl em models.json, confira esse endereço.`],
	[/thinking\.type\.(disabled|enabled).{0,40}not supported/i, (p) => `Este modelo de ${p} exige raciocínio adaptativo. Use /thinking para selecionar low ou um nível superior ou atualize o modelo em models.json.`],
	[/invalid effort level/i, (p) => `${p} recusou o nível de raciocínio solicitado. Sua organização pode ter definido um limite. Reduza o nível com /thinking e tente novamente.`],
	[/invalid signature in thinking block/i, (p) => `${p} rejeitou a assinatura de raciocínio de uma interação anterior. Inicie uma nova sessão com /new ou volte ao modelo original com /model.`],
	[/tool_choice.{0,60}not supported/i, (p) => `Este modelo de ${p} não aceita tool_choice obrigatório. Tente novamente com a seleção automática de ferramentas ou troque de modelo com /model.`],
	[/refused to complete the request|stop_reason.{0,5}refusal/i, () => `O modelo recusou a solicitação. Reformule a pergunta ou tente outro modelo com /model.`],
	[/\b50[0-4]\b|overloaded|high demand|unavailable|timed out|timeout|terminated|connection error|fetch failed|ECONNRESET/i, (p) => `${p} falhou ou excedeu o tempo de espera. A falha costuma ser temporária. Tente novamente ou troque de modelo com /model.`],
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
			`${hint ?? `${message.provider} retornou um erro.`} Se suspeitar de uma falha no Feynman, informe em https://github.com/Companion-Inc/feynman/issues. O comando /bug envia relatos à equipe do Pi.`,
			"warning",
		);
	});
}
