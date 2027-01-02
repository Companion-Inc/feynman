import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";

// Pi supplies these UI messages in English. Keep unknown provider instructions verbatim.
const messagesPtBr = new Map([
	["Enter API key", "Informe a chave de API"],
	["Enter Hugging Face token", "Informe o token do Hugging Face"],
	["Enter Cloudflare account ID", "Informe o ID da conta da Cloudflare"],
	["Enter Cloudflare AI Gateway ID", "Informe o ID do Cloudflare AI Gateway"],
	["Select Amazon Bedrock authentication method:", "Escolha como se autenticar no Amazon Bedrock:"],
	["Bearer token", "Token Bearer"],
	["AWS profile", "Perfil da AWS"],
	["Existing AWS credential chain", "Cadeia de credenciais existente da AWS"],
	["Enter Amazon Bedrock bearer token", "Informe o token Bearer do Amazon Bedrock"],
	["Enter AWS profile name", "Informe o nome do perfil da AWS"],
	["Amazon Bedrock supports AWS profiles, IAM credentials, and role-based credentials.", "O Amazon Bedrock aceita perfis da AWS, credenciais do IAM e credenciais baseadas em funções."],
	["Configure AWS credentials, then press Enter to continue", "Configure as credenciais da AWS e pressione Enter para continuar"],
	["Select Google Vertex AI authentication method:", "Escolha como se autenticar no Google Vertex AI:"],
	["Google Cloud API key", "Chave de API do Google Cloud"],
	["Application Default Credentials", "Credenciais padrão do aplicativo (ADC)"],
	["Service account credentials file", "Arquivo de credenciais da conta de serviço"],
	["Run `gcloud auth application-default login`, then provide the project and location.", "Execute `gcloud auth application-default login` e informe o projeto e a região."],
	["Provide a service account credentials file, project, and location.", "Informe o arquivo de credenciais da conta de serviço, o projeto e a região."],
	["Enter Google Cloud project ID", "Informe o ID do projeto do Google Cloud"],
	["Enter Google Cloud location", "Informe a região do Google Cloud"],
	["Enter service account credentials file path", "Informe o caminho do arquivo de credenciais da conta de serviço"],
	["Requests on the Google AI Ultra plan follow Google's Unpaid Services terms: Google may log and review prompts and responses.", "As solicitações do plano Google AI Ultra seguem os termos dos serviços gratuitos do Google. O Google pode registrar e analisar suas mensagens e respostas."],
	["GitHub Enterprise URL/domain (blank for github.com)", "URL ou domínio do GitHub Enterprise (deixe em branco para github.com)"],
	["Select Anthropic login method:", "Escolha como entrar na Anthropic:"],
	["Select OpenAI Codex login method:", "Escolha como entrar no OpenAI Codex:"],
	["Sign in to Radius:", "Entrar no Radius:"],
	["Browser login (default)", "Entrar pelo navegador (padrão)"],
	["Copy code login (headless)", "Copiar código de acesso (sem interface gráfica)"],
	["Device code login (headless)", "Entrar com o código do dispositivo (sem interface gráfica)"],
	["Sign in with browser (recommended)", "Entrar pelo navegador (recomendado)"],
	["Sign in with device code (when signing in from another device)", "Entrar com o código do dispositivo (para acesso por outro dispositivo)"],
	["A browser window should open. Complete login to finish.", "Uma janela do navegador deve abrir. Conclua o login para finalizar."],
	["Continue in your browser.", "Continue no navegador."],
	["Complete login in your browser, then copy the code Anthropic shows and paste it here.", "Conclua o login no navegador, copie o código exibido pela Anthropic e cole-o aqui."],
	["Paste the code Anthropic shows after you sign in:", "Cole o código exibido pela Anthropic após o login:"],
	["Complete login in your browser, or paste the final redirect URL here:", "Conclua o login no navegador ou cole aqui a URL final de redirecionamento:"],
	["Complete sign-in in your browser. If the callback does not complete, paste the final redirect URL here.", "Conclua o login no navegador. Se o redirecionamento não funcionar, cole aqui a URL final."],
	["Continue in your browser. If the browser is on another machine, paste the final address from its address bar here:", "Continue no navegador. Se estiver em outro computador, cole aqui o endereço final da barra de endereços:"],
	["Continue with Google in your browser. If the browser is on another machine, paste the final URL from its address bar here:", "Continue com o Google no navegador. Se estiver em outro computador, cole aqui a URL final da barra de endereços:"],
	["Exchanging authorization code for tokens...", "Trocando o código de autorização por tokens..."],
	["Exchanging authorization code for an API key...", "Trocando o código de autorização por uma chave de API..."],
	["Finishing sign-in...", "Concluindo o login..."],
	["Enabling models...", "Ativando modelos..."],
	["Enabling Meta Model API access...", "Ativando o acesso à Meta Model API..."],
]);

export function authMessage(message: string, lang = resolveActiveLanguage()): string {
	if (lang !== "pt-BR") return message;
	const apiKey = /^Enter (.+) API key$/.exec(message);
	if (apiKey) return `Informe a chave de API para ${apiKey[1]}`;
	if (/^Complete (login|sign-in) in your browser, or paste the authorization code \/ redirect URL here:$/.test(message)) {
		return "Conclua o login no navegador ou cole aqui o código de autorização ou a URL de redirecionamento:";
	}
	if (/^Complete (login|sign-in) in your browser\. If the browser is on another machine, paste the final redirect URL here\.$/.test(message)) {
		return "Conclua o login no navegador. Se estiver em outro computador, cole aqui a URL final de redirecionamento.";
	}
	return messagesPtBr.get(message) ?? message;
}
