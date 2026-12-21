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
	{ name: "help", args: "", section: "Project & Session", description: "Show grouped Feynman commands and prefill the editor with a selected command.", publicDocs: true },
	{ name: "init", args: "", section: "Project & Session", description: "Bootstrap AGENTS.md and session-log folders for a research project.", publicDocs: true },
	{ name: "outputs", args: "", section: "Project & Session", description: "Browse all research artifacts (papers, outputs, experiments, notes).", publicDocs: true },
	{ name: "service-tier", args: "", section: "Project & Session", description: "View or set the provider service tier override for supported models.", publicDocs: true },
	{ name: "tools", args: "", section: "Project & Session", description: "Browse public research tools with their source and parameter summary.", publicDocs: true },
];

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

export function isPublicLivePackageToolName(name) {
	return livePackageToolGroups.some((group) => group.tools.some((tool) => tool.name === name));
}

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
