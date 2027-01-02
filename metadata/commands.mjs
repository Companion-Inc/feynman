import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import { resolveActiveLanguage } from "./i18n.mjs";

function parseFrontmatter(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---\n?/);
	if (!match) return {};

	const frontmatter = {};
	for (const line of match[1].split("\n")) {
		const separator = line.indexOf(":");
		if (separator === -1) continue;
		const key = line.slice(0, separator).trim();
		const value = line.slice(separator + 1).trim();
		if (!key) continue;
		frontmatter[key] = value;
	}
	return frontmatter;
}

export function readPromptSpecs(appRoot) {
	const dir = resolve(appRoot, "prompts");
	return readdirSync(dir)
		.filter((f) => f.endsWith(".md"))
		.map((f) => {
			const text = readFileSync(resolve(dir, f), "utf8");
			const fm = parseFrontmatter(text);
			return {
				name: f.replace(/\.md$/, ""),
				description: fm.description ?? "",
				args: fm.args ?? "",
				section: fm.section ?? "Research Workflows",
				topLevelCli: fm.topLevelCli === "true",
			};
		});
}

const WORKFLOW_DESCRIPTIONS_PT_BR = {
	audit: "Compara o artigo com o código público e aponta divergências, omissões e riscos à reprodução.",
	autoresearch: "Testa hipóteses em ciclos limitados, mede os resultados e mantém as melhorias.",
	compare: "Compara fontes em uma matriz de consensos, divergências e confiança.",
	deepresearch: "Investiga um tema a fundo e gera um relatório com citações e registro das fontes.",
	draft: "Redige um artigo com base nos resultados da pesquisa, com seções, equações e afirmações claras.",
	lit: "Revisa a literatura de um tema, laboratório ou autor com base em fontes primárias.",
	log: "Registra o trabalho da sessão, os achados, as dúvidas em aberto e os próximos passos.",
	recipe: "Classifica receitas de treinamento de ML com base em artigos, dados, docs e código.",
	replicate: "Planeja a reprodução de um artigo ou resultado e só executa após escolher o ambiente.",
	review: "Avalia uma pesquisa, classifica os problemas por gravidade e propõe um plano de revisão.",
	summarize: "Resume artigos, relatórios, READMEs e PDFs lendo arquivos longos por trechos.",
};

export const extensionCommandSpecs = [
	{ name: "help", args: "", section: "Project & Session", description: "Show grouped Feynman commands and prefill the editor with a selected command.", publicDocs: true },
	{ name: "init", args: "", section: "Project & Session", description: "Bootstrap AGENTS.md and session-log folders for a research project.", publicDocs: true },
	{ name: "language", args: "[en|pt-BR]", section: "Project & Session", description: "Switch interface and response language between English and Brazilian Portuguese.", publicDocs: true },
	{ name: "outputs", args: "", section: "Project & Session", description: "Browse all research artifacts (papers, outputs, experiments, notes).", publicDocs: true },
	{ name: "service-tier", args: "", section: "Project & Session", description: "View or set the provider service tier override for supported models.", publicDocs: true },
	{ name: "tools", args: "", section: "Project & Session", description: "Browse public research tools with their source and parameter summary.", publicDocs: true },
];

const EXTENSION_COMMAND_DESCRIPTIONS_PT_BR = {
	help: "Mostra os comandos por grupo e insere o comando escolhido no editor.",
	init: "Cria o AGENTS.md e as pastas de registro das sessões do projeto.",
	language: "Alterna o idioma da interface e das respostas entre inglês e português do Brasil.",
	outputs: "Lista os artigos, resultados, experimentos e anotações da pesquisa.",
	"service-tier": "Consulta ou define o nível de serviço nos modelos compatíveis.",
	tools: "Mostra as ferramentas de pesquisa, suas origens e seus parâmetros.",
};

const SECTION_TITLES_PT_BR = {
	"Research Workflows": "Fluxos de pesquisa",
	"Project & Session": "Projeto e sessão",
	Setup: "Configuração",
	"Agents & Delegation": "Agentes e delegação",
	"Live Package Commands": "Comandos dos pacotes",
	"Web & Source Retrieval": "Web e fontes",
	"Document Access": "Acesso a documentos",
	Core: "Principais",
	"Model Management": "Modelos",
	AlphaXiv: "AlphaXiv",
	Utilities: "Utilitários",
};

export const livePackageCommandGroups = [
	{
		title: "Agents & Delegation",
		commands: [
			{ name: "subagents", usage: "/subagents" },
			{ name: "run", usage: "/run <agent> [task] [--bg] [--fork]" },
		],
	},
	{
		title: "Live Package Commands",
		commands: [
			{ name: "search", usage: "/search" },
			{ name: "websearch", usage: "/websearch" },
			{ name: "curator", usage: "/curator" },
			{ name: "hotkeys", usage: "/hotkeys" },
			{ name: "new", usage: "/new" },
			{ name: "quit", usage: "/quit" },
			{ name: "exit", usage: "/exit" },
		],
	},
];

const LIVE_PACKAGE_COMMANDS_PT_BR = {
	subagents: { usage: "/subagents", description: "Gerencia os subagentes." },
	run: { usage: "/run <agente> [tarefa] [--bg] [--fork]", description: "Executa uma tarefa com o agente indicado." },
	search: { usage: "/search", description: "Consulta resultados de buscas salvas." },
	websearch: { usage: "/websearch", description: "Abre a seleção de resultados de busca na web." },
	curator: { usage: "/curator", description: "Ativa ou configura a seleção de resultados." },
	hotkeys: { usage: "/hotkeys", description: "Mostra os atalhos de teclado." },
	new: { usage: "/new", description: "Inicia uma nova sessão." },
	quit: { usage: "/quit", description: "Encerra a sessão interativa." },
	exit: { usage: "/exit", description: "Encerra a sessão interativa." },
};

export const livePackageToolGroups = [
	{
		title: "Web & Source Retrieval",
		tools: [
			{ name: "web_search" },
			{ name: "fetch_content" },
			{ name: "get_search_content" },
			{ name: "code_search" },
		],
	},
	{
		title: "Document Access",
		tools: [
			{ name: "document_parse" },
			{ name: "document_search" },
			{ name: "document_screenshot" },
		],
	},
	{
		title: "Agents & Delegation",
		tools: [
			{ name: "subagent" },
			{ name: "subagent_agents" },
			{ name: "subagent_status" },
			{ name: "subagent_steer" },
			{ name: "subagent_resume" },
			{ name: "subagent_stop" },
			{ name: "subagent_wait" },
			{ name: "subagent_reply" },
			{ name: "subagent_workflow" },
		],
	},
];

const LIVE_PACKAGE_TOOL_DESCRIPTIONS_PT_BR = {
	web_search: "Faz uma busca na web.",
	fetch_content: "Obtém o conteúdo de uma página.",
	get_search_content: "Recupera o conteúdo de resultados de busca.",
	code_search: "Busca código e exemplos de uso.",
	document_parse: "Extrai o conteúdo de um documento.",
	document_search: "Pesquisa no texto de um documento.",
	document_screenshot: "Captura a imagem de uma página do documento.",
	subagent: "Delega uma tarefa a um subagente.",
	subagent_agents: "Lista e gerencia os subagentes disponíveis.",
	subagent_status: "Consulta o andamento das tarefas delegadas.",
	subagent_steer: "Envia novas orientações a um subagente em execução.",
	subagent_resume: "Retoma a execução de um subagente.",
	subagent_stop: "Interrompe a execução de um subagente.",
	subagent_wait: "Aguarda a conclusão de tarefas delegadas.",
	subagent_reply: "Responde a uma pergunta de um subagente.",
	subagent_workflow: "Executa um fluxo de trabalho com subagentes.",
};

export const cliCommandSections = [
	{
		title: "Core",
		commands: [
			{ usage: "feynman", description: "Launch the interactive REPL." },
			{ usage: "feynman chat [prompt]", description: "Start chat explicitly, optionally with an initial prompt." },
			{ usage: 'feynman -- "- prompt"', description: "Start with a dash-leading research prompt after the end-of-options delimiter." },
			{ usage: 'feynman --prompt="- prompt"', description: "Run a dash-leading research prompt once and exit." },
			{ usage: "feynman help", description: "Show CLI help." },
			{ usage: "feynman setup", description: "Run the guided setup wizard." },
			{ usage: "feynman setup preview", description: "Install or verify preview dependencies." },
			{ usage: "feynman doctor", description: "Diagnose config, auth, Pi runtime, and preview dependencies." },
			{ usage: "feynman status", description: "Show the current setup summary." },
			{ usage: "feynman language [en|pt-BR]", description: "Show or set the interface and response language." },
		],
	},
	{
		title: "Model Management",
		commands: [
			{ usage: "feynman model list", description: "List available models in Pi auth storage." },
			{ usage: "feynman model login [id]", description: "Authenticate a model provider with OAuth or API-key setup." },
			{ usage: "feynman model logout [id]", description: "Clear stored auth for a model provider." },
			{ usage: "feynman model set [provider/model]", description: "Set the default approved research model (also accepts provider:model); without one, pick from a list." },
			{ usage: "feynman model tier [value]", description: "View or set the request service tier override." },
		],
	},
	{
		title: "AlphaXiv",
		commands: [
			{ usage: "feynman alpha login", description: "Sign in to alphaXiv." },
			{ usage: "feynman alpha logout", description: "Clear alphaXiv auth." },
			{ usage: "feynman alpha status", description: "Check alphaXiv auth status." },
			{ usage: 'feynman alpha search "query"', description: "Search papers through Feynman's bundled alphaXiv client." },
			{ usage: "feynman alpha get <id-or-url>", description: "Fetch paper content and local annotations." },
			{ usage: 'feynman alpha ask <id-or-url> "question"', description: "Ask a question about a paper." },
			{ usage: "feynman alpha code <github-url> [path]", description: "Inspect a paper repository." },
			{ usage: "feynman alpha annotate ...", description: "Read, write, list, or clear local paper notes." },
		],
	},
	{
		title: "Utilities",
		commands: [
			{ usage: "feynman packages list", description: "Show core and optional Pi package presets." },
			{ usage: "feynman packages install <preset>", description: "Install optional package presets on demand." },
			{ usage: "feynman packages remove <preset>", description: "Remove an installed optional package preset." },
			{ usage: "feynman mcp <add|list|remove|...>", description: "Add and manage MCP servers, such as a Zotero library. Same as Pi's `mcp` command; servers are stored in ~/.feynman/agent/mcp.json." },
			{ usage: "feynman search status", description: "Show Pi web-access status and config path." },
			{ usage: "feynman search set <provider> [api-key]", description: "Set the web search provider and optionally save its API key." },
			{ usage: "feynman search clear", description: "Reset web search provider to auto while preserving API keys." },
			{ usage: "feynman update [package]", description: "Update optional Pi packages you installed, or one of them. Core packages update with Feynman." },
		],
	},
];

const CLI_COMMAND_SECTIONS_PT_BR = [
	{
		title: "Principais",
		commands: [
			{ usage: "feynman", description: "Abre o terminal interativo." },
			{ usage: "feynman chat [mensagem]", description: "Inicia uma conversa com uma mensagem inicial opcional." },
			{ usage: 'feynman -- "- mensagem"', description: "Inicia uma pesquisa com uma mensagem que começa com hífen." },
			{ usage: 'feynman --prompt="- mensagem"', description: "Envia uma única mensagem que começa com hífen e encerra." },
			{ usage: "feynman help", description: "Mostra a ajuda do terminal." },
			{ usage: "feynman setup", description: "Inicia a configuração guiada." },
			{ usage: "feynman setup preview", description: "Instala ou verifica as dependências de visualização." },
			{ usage: "feynman doctor", description: "Verifica a configuração, o acesso, o Pi e as dependências de visualização." },
			{ usage: "feynman status", description: "Mostra um resumo da configuração atual." },
			{ usage: "feynman language [en|pt-BR]", description: "Consulta ou define o idioma da interface e das respostas." },
		],
	},
	{
		title: "Modelos",
		commands: [
			{ usage: "feynman model list", description: "Lista os modelos disponíveis para as contas conectadas ao Pi." },
			{ usage: "feynman model login [id]", description: "Conecta a um provedor de modelos via OAuth ou chave de API." },
			{ usage: "feynman model logout [id]", description: "Remove as credenciais salvas de um provedor de modelos." },
			{ usage: "feynman model set [provedor/modelo]", description: "Define o modelo de pesquisa padrão. Aceita provedor:modelo ou abre a lista se você omitir." },
			{ usage: "feynman model tier [valor]", description: "Consulta ou define o nível de serviço das solicitações." },
		],
	},
	{
		title: "AlphaXiv",
		commands: [
			{ usage: "feynman alpha login", description: "Entra no alphaXiv." },
			{ usage: "feynman alpha logout", description: "Remove as credenciais do alphaXiv." },
			{ usage: "feynman alpha status", description: "Verifica a conexão com a conta do alphaXiv." },
			{ usage: 'feynman alpha search "consulta"', description: "Busca artigos pelo cliente alphaXiv do Feynman." },
			{ usage: "feynman alpha get <id-ou-url>", description: "Obtém o conteúdo do artigo e as anotações locais." },
			{ usage: 'feynman alpha ask <id-ou-url> "pergunta"', description: "Faz uma pergunta sobre um artigo." },
			{ usage: "feynman alpha code <url-do-github> [caminho]", description: "Examina o repositório de um artigo." },
			{ usage: "feynman alpha annotate ...", description: "Lê, grava, lista ou apaga anotações locais sobre artigos." },
		],
	},
	{
		title: "Utilitários",
		commands: [
			{ usage: "feynman packages list", description: "Lista os pacotes do Pi incluídos e os opcionais." },
			{ usage: "feynman packages install <pacote>", description: "Instala um pacote opcional." },
			{ usage: "feynman packages remove <pacote>", description: "Remove um pacote opcional instalado." },
			{ usage: "feynman mcp <add|list|remove|...>", description: "Gerencia servidores MCP, como uma biblioteca do Zotero. Salva em ~/.feynman/agent/mcp.json." },
			{ usage: "feynman search status", description: "Mostra o estado do acesso à web e o caminho da configuração." },
			{ usage: "feynman search set <provedor> [chave-de-api]", description: "Define o provedor de busca na web e salva a chave de API opcional." },
			{ usage: "feynman search clear", description: "Restaura a busca automática na web e mantém as chaves de API." },
			{ usage: "feynman update [pacote]", description: "Atualiza um ou todos os pacotes opcionais. Os demais acompanham o Feynman." },
		],
	},
];

export const legacyFlags = [
	{ usage: '--prompt, -p "<text>"', description: "Run one prompt and exit." },
	{ usage: "--alpha-login", description: "Sign in to alphaXiv and exit." },
	{ usage: "--alpha-logout", description: "Clear alphaXiv auth and exit." },
	{ usage: "--alpha-status", description: "Show alphaXiv auth status and exit." },
	{ usage: "--model <model>", description: "Force an approved research model: provider/model, a bare ID, or a short name; add :high etc. for thinking." },
	{ usage: "--service-tier <tier>", description: "Override request service tier for this run." },
	{ usage: "--thinking <level>", description: "Set thinking level: off | minimal | low | medium | high | xhigh | max." },
	{ usage: "--cwd <path>", description: "Set the working directory for tools." },
	{ usage: "--session-dir <path>", description: "Set the session storage directory." },
	{ usage: "--new-session", description: "Start a new persisted session." },
	{ usage: "--tui-mode <fullscreen|regular>", description: "Run the terminal UI fullscreen (default) or in the normal scrollback." },
	{ usage: "--continue, -c", description: "Continue the most recent session (default for an interactive launch)." },
	{ usage: "--resume, -r", description: "Pick a previous session to resume." },
	{ usage: "--session <path|id>", description: "Open a specific session." },
	{ usage: "--fork <path|id>", description: "Fork a session into a new one." },
	{ usage: "--no-session", description: "Use an in-memory session that is not persisted." },
	{ usage: "--no-themes", description: "Skip theme loading (passed by ACP adapters such as pi-acp)." },
	{ usage: "--export <session.jsonl> [out.html]", description: "Export a session file to HTML and exit." },
	{ usage: "--doctor", description: "Alias for `feynman doctor`." },
	{ usage: "--setup-preview", description: "Alias for `feynman setup preview`." },
];

const LEGACY_FLAGS_PT_BR = [
	{ usage: '--prompt, -p "<texto>"', description: "Envia uma única mensagem e encerra." },
	{ usage: "--alpha-login", description: "Entra no alphaXiv e encerra." },
	{ usage: "--alpha-logout", description: "Remove as credenciais do alphaXiv e encerra." },
	{ usage: "--alpha-status", description: "Mostra o estado da conexão com o alphaXiv e encerra." },
	{ usage: "--model <modelo>", description: "Usa um modelo aprovado por nome curto, ID ou provedor/modelo (ex.: :high para raciocínio)." },
	{ usage: "--service-tier <nível>", description: "Define o nível de serviço só para esta execução." },
	{ usage: "--thinking <nível>", description: "Define o nível de raciocínio: off | minimal | low | medium | high | xhigh | max." },
	{ usage: "--cwd <caminho>", description: "Define a pasta de trabalho das ferramentas." },
	{ usage: "--session-dir <caminho>", description: "Define a pasta onde as sessões são salvas." },
	{ usage: "--new-session", description: "Inicia uma nova sessão e a salva." },
	{ usage: "--tui-mode <fullscreen|regular>", description: "Usa a tela cheia (padrão) ou mantém o histórico do terminal (regular)." },
	{ usage: "--continue, -c", description: "Retoma a sessão mais recente (padrão ao abrir em modo interativo)." },
	{ usage: "--resume, -r", description: "Permite escolher uma sessão anterior para retomar." },
	{ usage: "--session <caminho|id>", description: "Abre uma sessão específica." },
	{ usage: "--fork <caminho|id>", description: "Cria uma sessão a partir de outra." },
	{ usage: "--no-session", description: "Mantém a sessão apenas na memória." },
	{ usage: "--no-themes", description: "Ignora os temas (usado por adaptadores ACP como pi-acp)." },
	{ usage: "--export <sessão.jsonl> [saída.html]", description: "Exporta uma sessão para HTML e encerra." },
	{ usage: "--doctor", description: "Equivale a `feynman doctor`." },
	{ usage: "--setup-preview", description: "Equivale a `feynman setup preview`." },
];

export const topLevelCommandNames = ["alpha", "chat", "doctor", "help", "language", "mcp", "model", "packages", "search", "setup", "status", "update"];

export function isPublicLivePackageToolName(name) {
	return livePackageToolGroups.some((group) => group.tools.some((tool) => tool.name === name));
}

export function getLivePackageToolDescription(name, fallback = "", lang = resolveActiveLanguage()) {
	if (lang === "pt-BR" && Object.hasOwn(LIVE_PACKAGE_TOOL_DESCRIPTIONS_PT_BR, name)) {
		return LIVE_PACKAGE_TOOL_DESCRIPTIONS_PT_BR[name];
	}
	return fallback;
}

export function getLivePackageCommandGroups(lang = resolveActiveLanguage()) {
	if (lang !== "pt-BR") return livePackageCommandGroups;
	return livePackageCommandGroups.map((group) => ({
		title: getHelpSectionTitle(group.title, lang),
		commands: group.commands.map((cmd) => {
			const translated = LIVE_PACKAGE_COMMANDS_PT_BR[cmd.name];
			return translated ? { name: cmd.name, ...translated } : cmd;
		}),
	}));
}

export function getLivePackageToolGroups(lang = resolveActiveLanguage()) {
	if (lang !== "pt-BR") return livePackageToolGroups;
	return livePackageToolGroups.map((group) => ({
		title: getHelpSectionTitle(group.title, lang),
		tools: group.tools.map((tool) => ({
			name: tool.name,
			description: LIVE_PACKAGE_TOOL_DESCRIPTIONS_PT_BR[tool.name],
		})),
	}));
}

export function getHelpSectionTitle(title, lang = resolveActiveLanguage()) {
	return lang === "pt-BR" ? (SECTION_TITLES_PT_BR[title] ?? title) : title;
}

export function getWorkflowDescription(name, fallbackEn = "", lang = resolveActiveLanguage()) {
	if (lang === "pt-BR" && Object.hasOwn(WORKFLOW_DESCRIPTIONS_PT_BR, name)) {
		return WORKFLOW_DESCRIPTIONS_PT_BR[name];
	}
	return fallbackEn;
}

export function getCliCommandSections(lang = resolveActiveLanguage()) {
	return lang === "pt-BR" ? CLI_COMMAND_SECTIONS_PT_BR : cliCommandSections;
}

export function getLegacyFlags(lang = resolveActiveLanguage()) {
	return lang === "pt-BR" ? LEGACY_FLAGS_PT_BR : legacyFlags;
}

export function formatSlashUsage(command) {
	return `/${command.name}${command.args ? ` ${command.args}` : ""}`;
}

export function formatCliWorkflowUsage(command) {
	return `feynman ${command.name}${command.args ? ` ${command.args}` : ""}`;
}

export function getExtensionCommandSpec(name, lang = resolveActiveLanguage()) {
	const spec = extensionCommandSpecs.find((command) => command.name === name);
	if (!spec || lang !== "pt-BR") return spec;
	return { ...spec, description: EXTENSION_COMMAND_DESCRIPTIONS_PT_BR[name] ?? spec.description };
}
