import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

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

export const extensionCommandSpecs = [
	{ name: "help", args: "", section: "Project & Session", description: "Mostra os comandos por grupo e insere o comando escolhido no editor.", publicDocs: true },
	{ name: "init", args: "", section: "Project & Session", description: "Cria o AGENTS.md e as pastas de registro das sessões do projeto.", publicDocs: true },
	{ name: "outputs", args: "", section: "Project & Session", description: "Lista os artigos, resultados, experimentos e anotações da pesquisa.", publicDocs: true },
	{ name: "service-tier", args: "", section: "Project & Session", description: "Consulta ou define o nível de serviço nos modelos compatíveis.", publicDocs: true },
	{ name: "tools", args: "", section: "Project & Session", description: "Mostra as ferramentas de pesquisa, suas origens e seus parâmetros.", publicDocs: true },
];

export const livePackageCommandGroups = [
	{
		title: "Agentes e delegação",
		commands: [
			{ name: "subagents", usage: "/subagents", description: "Gerencia os subagentes." },
			{ name: "run", usage: "/run <agente> [tarefa] [--bg] [--fork]", description: "Executa uma tarefa com o agente indicado." },
		],
	},
	{
		title: "Comandos dos pacotes",
		commands: [
			{ name: "search", usage: "/search", description: "Consulta os resultados de buscas salvas." },
			{ name: "websearch", usage: "/websearch", description: "Abre a seleção de resultados de busca na web." },
			{ name: "curator", usage: "/curator", description: "Ativa ou configura a seleção de resultados." },
			{ name: "hotkeys", usage: "/hotkeys", description: "Mostra os atalhos de teclado." },
			{ name: "new", usage: "/new", description: "Inicia uma nova sessão." },
			{ name: "quit", usage: "/quit", description: "Encerra a sessão interativa." },
			{ name: "exit", usage: "/exit", description: "Encerra a sessão interativa." },
		],
	},
];

export const livePackageToolGroups = [
	{
		title: "Web e fontes",
		tools: [
			{ name: "web_search", description: "Faz uma busca na web." },
			{ name: "fetch_content", description: "Obtém o conteúdo de uma página." },
			{ name: "get_search_content", description: "Recupera o conteúdo de resultados de busca." },
			{ name: "code_search", description: "Busca código e exemplos de uso." },
		],
	},
	{
		title: "Acesso a documentos",
		tools: [
			{ name: "document_parse", description: "Extrai o conteúdo de um documento." },
			{ name: "document_search", description: "Pesquisa no texto de um documento." },
			{ name: "document_screenshot", description: "Captura uma imagem de uma página do documento." },
		],
	},
	{
		title: "Agentes e delegação",
		tools: [
			{ name: "subagent", description: "Delega uma tarefa a um subagente." },
			{ name: "subagent_agents", description: "Lista e gerencia os subagentes disponíveis." },
			{ name: "subagent_status", description: "Consulta o andamento das tarefas delegadas." },
			{ name: "subagent_steer", description: "Envia novas orientações a um subagente em execução." },
			{ name: "subagent_resume", description: "Retoma a execução de um subagente." },
			{ name: "subagent_stop", description: "Interrompe a execução de um subagente." },
			{ name: "subagent_wait", description: "Aguarda a conclusão de tarefas delegadas." },
			{ name: "subagent_reply", description: "Responde a uma pergunta de um subagente." },
			{ name: "subagent_workflow", description: "Executa um fluxo de trabalho com subagentes." },
		],
	},
];

const liveTools = new Map(livePackageToolGroups.flatMap((group) => group.tools.map((tool) => [tool.name, tool])));

export function getLivePackageToolSpec(name) {
	return liveTools.get(name);
}

export function isPublicLivePackageToolName(name) {
	return liveTools.has(name);
}

export const cliCommandSections = [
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
		],
	},
	{
		title: "Modelos",
		commands: [
			{ usage: "feynman model list", description: "Lista os modelos disponíveis para as contas conectadas ao Pi." },
			{ usage: "feynman model login [id]", description: "Conecta a um provedor de modelos via OAuth ou chave de API." },
			{ usage: "feynman model logout [id]", description: "Remove as credenciais salvas de um provedor de modelos." },
			{ usage: "feynman model set [provedor/modelo]", description: "Define o modelo de pesquisa padrão. Aceita provedor:modelo ou abre a lista se você omitir o modelo." },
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
			{ usage: "feynman mcp <add|list|remove|...>", description: "Gerencia servidores MCP, como uma biblioteca do Zotero. Usa o comando mcp do Pi e salva os servidores em ~/.feynman/agent/mcp.json." },
			{ usage: "feynman search status", description: "Mostra o estado do acesso à web e o caminho da configuração." },
			{ usage: "feynman search set <provedor> [chave-de-api]", description: "Define o provedor de busca na web e, se informada, salva a chave de API." },
			{ usage: "feynman search clear", description: "Restaura a busca automática na web e mantém as chaves de API." },
			{ usage: "feynman update [pacote]", description: "Atualiza um ou todos os pacotes opcionais. Os demais são atualizados com o Feynman." },
		],
	},
];

export const legacyFlags = [
	{ usage: '--prompt, -p "<texto>"', description: "Envia uma única mensagem e encerra." },
	{ usage: "--alpha-login", description: "Entra no alphaXiv e encerra." },
	{ usage: "--alpha-logout", description: "Remove as credenciais do alphaXiv e encerra." },
	{ usage: "--alpha-status", description: "Mostra o estado da conexão com o alphaXiv e encerra." },
	{ usage: "--model <modelo>", description: "Usa um modelo aprovado pelo nome curto, ID ou provedor/modelo. Acrescente :high, por exemplo, para ajustar o raciocínio." },
	{ usage: "--service-tier <nível>", description: "Define o nível de serviço só para esta execução." },
	{ usage: "--thinking <nível>", description: "Define o nível de raciocínio (off, minimal, low, medium, high, xhigh ou max)." },
	{ usage: "--cwd <caminho>", description: "Define a pasta de trabalho das ferramentas." },
	{ usage: "--session-dir <caminho>", description: "Define a pasta onde as sessões são salvas." },
	{ usage: "--new-session", description: "Inicia uma nova sessão e a salva." },
	{ usage: "--tui-mode <fullscreen|regular>", description: "Usa a tela cheia (fullscreen, padrão) ou mantém o histórico do terminal (regular)." },
	{ usage: "--continue, -c", description: "Retoma a sessão mais recente, como na abertura interativa padrão." },
	{ usage: "--resume, -r", description: "Permite escolher uma sessão anterior para retomar." },
	{ usage: "--session <caminho|id>", description: "Abre uma sessão específica." },
	{ usage: "--fork <caminho|id>", description: "Cria uma sessão a partir de outra." },
	{ usage: "--no-session", description: "Mantém a sessão apenas na memória." },
	{ usage: "--no-themes", description: "Ignora os temas. Adaptadores ACP como pi-acp usam esta opção." },
	{ usage: "--export <sessão.jsonl> [saída.html]", description: "Exporta uma sessão para HTML e encerra." },
	{ usage: "--doctor", description: "Equivale a `feynman doctor`." },
	{ usage: "--setup-preview", description: "Equivale a `feynman setup preview`." },
];

export const topLevelCommandNames = ["alpha", "chat", "doctor", "help", "mcp", "model", "packages", "search", "setup", "status", "update"];

export function formatSlashUsage(command) {
	return `/${command.name}${command.args ? ` ${command.args}` : ""}`;
}

export function formatCliWorkflowUsage(command) {
	return `feynman ${command.name}${command.args ? ` ${command.args}` : ""}`;
}

export function getExtensionCommandSpec(name) {
	return extensionCommandSpecs.find((command) => command.name === name);
}
