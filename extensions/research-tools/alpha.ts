import {
	annotatePaper,
	askPaper,
	clearPaperAnnotation,
	disconnect,
	getPaper,
	isLoggedIn,
	listPaperAnnotations,
	readPaperCode,
	searchPapers,
} from "@companion-ai/alpha-hub/lib";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { extractPaperSections } from "./alpha-sections.js";
import { searchArxiv } from "./science-database-arxiv.js";
import { searchOpenAlex } from "./science-database-openalex.js";
import { formatText } from "./science-database-utils.js";

const ARXIV_ID = /(?:^|arxiv\.org\/(?:abs|pdf)\/|alphaxiv\.org\/(?:abs|overview)\/)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i;
const paperSectionsSchema = Type.Unsafe<string[]>({
	type: "array",
	items: Type.String({
		description: "Seções a extrair do conteúdo. Os valores aceitos são abstract, introduction, methodology, experiments, results, discussion, limitations e conclusion.",
	}),
});
const reply = (result: unknown) => ({ content: [{ type: "text" as const, text: formatText(result) }], details: result });

async function withPaperFallback<T>(
	run: () => Promise<T>,
	fallback?: { source: string; run: () => Promise<Record<string, unknown>> },
): Promise<T | Record<string, unknown>> {
	try {
		return await run();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (fallback) {
			try {
				return { fallbackNote: `O alphaXiv não respondeu (${message}). A fonte destes resultados é ${fallback.source}.`, ...(await fallback.run()) };
			} catch {}
		}
		throw new Error(
			`${message}\nO alphaXiv não respondeu a esta solicitação. Use feynman_science_database_search com a fonte "arxiv" ou "semanticscholar" ou use fetch_content em https://arxiv.org/abs/<id>.`,
		);
	}
}

export function registerAlphaTools(pi: ExtensionAPI, signedIn = isLoggedIn()): void {
	pi.on("session_shutdown", async () => { await disconnect(); });
	const registerAccountTool: ExtensionAPI["registerTool"] = signedIn ? (tool) => pi.registerTool(tool) : () => {};

	registerAccountTool({
		name: "alpha_search",
		label: "Buscar no alphaXiv",
		description: "Busca artigos científicos no alphaXiv. Os modos são semantic (padrão, use consultas de 2 a 3 frases), keyword (termos exatos), agentic (busca ampla em várias etapas), both e all.",
		parameters: Type.Object({
			query: Type.String({ description: "Termos da busca." }),
			mode: Type.Optional(Type.String({ description: "Modo de busca. Use semantic, keyword, both, agentic ou all." })),
		}),
		execute: async (_id, params) =>
			reply(await withPaperFallback(() => searchPapers(params.query, params.mode?.trim() || "semantic"), {
				source: "a busca semântica do OpenAlex",
				run: () => searchOpenAlex({ source: "openalex", query: `semantic: ${params.query}`, limit: 10 }),
			})),
	});

	registerAccountTool({
		name: "alpha_get_paper",
		label: "Obter artigo do alphaXiv",
		description: "Obtém o relatório do artigo gerado por IA ou o texto integral original, além de eventuais anotações locais. Os filtros opcionais retornam apenas as seções solicitadas quando elas podem ser identificadas.",
		parameters: Type.Object({
			paper: Type.String({ description: "ID ou URL do arXiv, ou URL do alphaXiv." }),
			fullText: Type.Optional(Type.Boolean({ description: "Retorna o texto integral original em vez do relatório gerado por IA." })),
			section: Type.Optional(Type.String({ description: "Seção a extrair do conteúdo. Use abstract, introduction, methodology, experiments, results, discussion, limitations ou conclusion." })),
			sections: Type.Optional(paperSectionsSchema),
		}),
		execute: async (_id, params) => {
			const arxivId = ARXIV_ID.exec(params.paper.trim())?.[1];
			const result = await withPaperFallback(() => getPaper(params.paper, { fullText: params.fullText }), arxivId ? {
				source: "o arXiv (apenas metadados e resumo, sem texto integral ou seções)",
				run: () => searchArxiv({ query: arxivId }),
			} : undefined);
			if ("fallbackNote" in result) return reply(result);
			const extracted = extractPaperSections(result.content, params.section, params.sections);
			return reply(extracted.requested.length
				? { ...result, content: Object.keys(extracted.selected).length > 0 ? extracted.selected : result.content, requestedSections: extracted.requested, missingSections: extracted.missing }
				: result);
		},
	});

	registerAccountTool({
		name: "alpha_ask_paper",
		label: "Perguntar sobre um artigo no alphaXiv",
		description: "Faz uma pergunta específica sobre um artigo do arXiv ou do alphaXiv. Usa IA para analisar o PDF e responder. Para artigos identificados apenas por DOI, use fetch_content no PDF de acesso aberto ou no texto integral do Europe PMC.",
		parameters: Type.Object({
			paper: Type.String({ description: "ID ou URL do arXiv, ou URL do alphaXiv." }),
			question: Type.String({ description: "Pergunta sobre o artigo." }),
		}),
		execute: async (_id, params) => {
			const arxivId = ARXIV_ID.exec(params.paper.trim())?.[1];
			return reply(await withPaperFallback(() => askPaper(params.paper, params.question), arxivId ? {
				source: "o arXiv (metadados e resumo). A pergunta ficou sem resposta. Responda com base no resumo ou leia o texto integral com fetch_content no PDF do arXiv",
				run: () => searchArxiv({ query: arxivId }),
			} : undefined));
		},
	});

	pi.registerTool({
		name: "alpha_annotate_paper",
		label: "Anotar artigo no alphaXiv",
		description: "Salva ou apaga uma anotação local persistente sobre um artigo.",
		parameters: Type.Object({
			paper: Type.String({ description: "Identificador do artigo (ID do arXiv ou URL)." }),
			note: Type.Optional(Type.String({ description: "Texto da anotação. Omita quando clear=true." })),
			clear: Type.Optional(Type.Boolean({ description: "Apaga a anotação existente." })),
		}),
		execute: async (_id, params) => {
			if (params.clear) return reply(await clearPaperAnnotation(params.paper));
			if (params.note) return reply(await annotatePaper(params.paper, params.note));
			throw new Error("Informe note ou use clear=true.");
		},
	});

	pi.registerTool({
		name: "alpha_list_annotations",
		label: "Listar anotações do alphaXiv",
		description: "Lista todas as anotações de artigos salvas localmente.",
		parameters: Type.Object({}),
		execute: async () => reply(await listPaperAnnotations()),
	});

	registerAccountTool({
		name: "alpha_read_code",
		label: "Ler código pelo alphaXiv",
		description: "Lê arquivos do repositório do artigo no GitHub. Use '/' para ver o resumo do repositório.",
		parameters: Type.Object({
			githubUrl: Type.String({ description: "URL do repositório no GitHub." }),
			path: Type.Optional(Type.String({ description: "Caminho do arquivo ou diretório. O padrão é '/'." })),
		}),
		execute: async (_id, params) => reply(await readPaperCode(params.githubUrl, params.path?.trim() || "/")),
	});
}
