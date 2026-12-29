import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { formatText, parseRetryAfterMs, recordValue, REQUEST_TIMEOUT_MS, safeLimit, sleep, withTimeout } from "./science-database-utils.js";

type RepoType = "model" | "dataset" | "space";

const HF_API_BASE = "https://huggingface.co/api";
const HF_BASE = "https://huggingface.co";
const DEFAULT_RETRY_WAIT_MS = 1_500;
const MAX_RETRY_WAIT_MS = 5_000;
const BLOCKED_FILE_EXTENSIONS = new Set([
	".7z", ".bin", ".ckpt", ".gguf", ".h5", ".joblib", ".onnx", ".ot",
	".parquet", ".pt", ".pth", ".safetensors", ".tar", ".tgz", ".zip",
]);
const API_SEGMENT: Record<RepoType, string> = { model: "models", dataset: "datasets", space: "spaces" };
const RESOLVE_PREFIX: Record<RepoType, string> = { model: "", dataset: "datasets/", space: "spaces/" };

let hfRetryDelayOverrideMs: number | undefined;
export function setHuggingFaceRetryDelayForTests(ms?: number): void {
	hfRetryDelayOverrideMs = ms !== undefined && ms >= 0 ? ms : undefined;
}

const encodeRepoId = (repo: string): string => repo.split("/").map(encodeURIComponent).join("/");
const hfToken = (): string | undefined => (process.env.HF_TOKEN ?? process.env.HUGGINGFACE_HUB_TOKEN)?.trim() || undefined;

async function fetchWithTimeoutAndRetry(url: string, errorPrefix: string): Promise<Response> {
	const token = hfToken();
	const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
	for (let attempt = 0; attempt <= 1; attempt += 1) {
		try {
			const response = await withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetch(url, { headers, signal }));
			if (response.status === 429 && attempt === 0) {
				const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
				const waitMs = hfRetryDelayOverrideMs ?? Math.min(retryAfter ?? DEFAULT_RETRY_WAIT_MS, MAX_RETRY_WAIT_MS);
				if (waitMs > 0) await sleep(waitMs);
				continue;
			}
			if (!response.ok) {
				const suffix = !token && (response.status === 401 || response.status === 429)
					? " Defina HF_TOKEN (ou HUGGINGFACE_HUB_TOKEN) para autenticar o acesso e aumentar o limite de solicitações."
					: "";
				throw new Error(`${errorPrefix}: ${response.status} ${response.statusText}${suffix}`);
			}
			return response;
		} catch (error) {
			if (error instanceof Error && error.name === "AbortError") {
				throw new Error(`O Hugging Face não respondeu em ${REQUEST_TIMEOUT_MS / 1000} s. Tente novamente ou defina HF_TOKEN se tiver atingido o limite de solicitações.`);
			}
			throw error;
		}
	}
	throw new Error(`${errorPrefix}: limite de tentativas excedido`);
}

async function datasetInfo(dataset: string): Promise<unknown> {
	const encoded = encodeRepoId(dataset.trim());
	const record = recordValue(await (await fetchWithTimeoutAndRetry(`${HF_API_BASE}/datasets/${encoded}`, "Falha na solicitação ao Hugging Face")).json());
	const card = recordValue(record.cardData);
	return {
		id: record.id,
		author: record.author,
		sha: record.sha,
		lastModified: record.lastModified,
		private: record.private,
		gated: record.gated,
		disabled: record.disabled,
		downloads: record.downloads,
		likes: record.likes,
		tags: record.tags,
		cardData: record.cardData,
		datasetInfo: card.dataset_info ?? card.dataset_infos,
		siblings: record.siblings,
		url: `${HF_BASE}/datasets/${encoded}`,
	};
}

async function repoFiles(params: { repo: string; repoType: RepoType; revision?: string; path?: string; recursive?: boolean; limit?: number }): Promise<unknown> {
	const encoded = encodeRepoId(params.repo.trim());
	const revision = encodeURIComponent(params.revision?.trim() || "main");
	const cleanPath = params.path?.trim().replace(/^\/+/, "");
	const pathSuffix = cleanPath ? `/${cleanPath.split("/").map(encodeURIComponent).join("/")}` : "";
	const query = new URLSearchParams({ recursive: params.recursive ? "true" : "false" });
	const data = await (await fetchWithTimeoutAndRetry(`${HF_API_BASE}/${API_SEGMENT[params.repoType]}/${encoded}/tree/${revision}${pathSuffix}?${query}`, "Falha na solicitação ao Hugging Face")).json();
	const files = Array.isArray(data) ? data : [];
	const limit = safeLimit(params.limit, 200, 1000);
	return {
		repo: params.repo,
		repoType: params.repoType,
		revision: params.revision || "main",
		path: cleanPath || "",
		count: files.length,
		truncated: files.length > limit,
		files: files.slice(0, limit),
		url: `${HF_BASE}/${RESOLVE_PREFIX[params.repoType]}${encoded}/tree/${revision}${pathSuffix}`,
	};
}

async function readRepoFile(params: { repo: string; repoType: RepoType; path: string; revision?: string; maxChars?: number }): Promise<unknown> {
	const encoded = encodeRepoId(params.repo.trim());
	const revision = encodeURIComponent(params.revision?.trim() || "main");
	const cleanPath = params.path.trim().replace(/^\/+/, "");
	const fileName = cleanPath.split("/").pop() ?? "";
	const dot = fileName.lastIndexOf(".");
	if (dot >= 0 && BLOCKED_FILE_EXTENSIONS.has(fileName.slice(dot).toLowerCase())) {
		throw new Error(`Leitura bloqueada porque o arquivo do Hugging Face parece grande ou binário: ${cleanPath}`);
	}
	const url = `${HF_BASE}/${RESOLVE_PREFIX[params.repoType]}${encoded}/resolve/${revision}/${cleanPath.split("/").map(encodeURIComponent).join("/")}`;
	const response = await fetchWithTimeoutAndRetry(url, "Falha ao ler o arquivo do Hugging Face");
	const text = await response.text();
	const maxChars = safeLimit(params.maxChars, 20_000, 60_000);
	return {
		repo: params.repo,
		repoType: params.repoType,
		revision: params.revision || "main",
		path: cleanPath,
		contentType: response.headers.get("content-type") ?? "",
		sizeChars: text.length,
		truncated: text.length > maxChars,
		content: text.length <= maxChars ? text : `${text.slice(0, maxChars)}\n\n[texto truncado, ${text.length - maxChars} caracteres omitidos]`,
		url,
	};
}

const toolReply = (result: unknown) => ({ content: [{ type: "text" as const, text: formatText(result) }], details: result });

export function registerHuggingFaceTools(pi: ExtensionAPI): void {
	const repoTypeSchema = Type.Optional(
		Type.Union([Type.Literal("model"), Type.Literal("dataset"), Type.Literal("space")], { description: "Tipo de repositório no Hub. O padrão é dataset." }),
	);
	pi.registerTool({
		name: "hf_dataset_info",
		label: "Informações sobre o conjunto de dados do Hugging Face",
		description: "Consulta metadados, etiquetas, ficha do conjunto de dados, atributos de dataset_info, partições e outros arquivos do Hugging Face. Usa HF_TOKEN ou HUGGINGFACE_HUB_TOKEN quando configurado.",
		promptSnippet: "Consulta metadados do conjunto de dados do Hugging Face, atributos, partições, etiquetas, condições de acesso e outros arquivos.",
		promptGuidelines: [
			"Use hf_dataset_info antes de afirmar que um conjunto de dados do Hugging Face é adequado para uma receita de aprendizado de máquina ou um plano de replicação.",
			"Use os dados sobre atributos e partições de hf_dataset_info como evidência. Se faltarem, indique que o esquema ou a disponibilidade ainda precisa de verificação.",
		],
		parameters: Type.Object({ dataset: Type.String({ description: "ID do repositório do conjunto de dados, por exemplo HuggingFaceH4/ultrachat_200k." }) }),
		execute: async (_id, params) => toolReply(await datasetInfo(params.dataset)),
	});
	pi.registerTool({
		name: "hf_repo_files",
		label: "Arquivos do repositório no Hugging Face",
		description: "Lista os arquivos de um repositório de modelo, conjunto de dados ou Space no Hugging Face. Consulte a lista antes da leitura para evitar arquivos grandes.",
		promptSnippet: "Lista os arquivos de um repositório de modelo, conjunto de dados ou Space no Hugging Face antes da leitura de arquivos pequenos específicos.",
		promptGuidelines: ["Use hf_repo_files antes de hf_repo_read_file para evitar arquivos grandes de pesos de modelos, arquivos compactados e fragmentos de conjuntos de dados."],
		parameters: Type.Object({
			repo: Type.String({ description: "ID do repositório no Hub, por exemplo HuggingFaceH4/ultrachat_200k ou openai-community/gpt2." }),
			repoType: repoTypeSchema,
			revision: Type.Optional(Type.String({ description: "Revisão, branch, tag ou commit do Git. O padrão é main." })),
			path: Type.Optional(Type.String({ description: "Caminho opcional do subdiretório." })),
			recursive: Type.Optional(Type.Boolean({ description: "Define se a listagem é recursiva. O padrão é false." })),
			limit: Type.Optional(Type.Number({ description: "Número máximo de arquivos a listar. O padrão é 200 e o limite é 1.000." })),
		}),
		execute: async (_id, params) => toolReply(await repoFiles({ ...params, repoType: (params.repoType ?? "dataset") as RepoType })),
	});
	pi.registerTool({
		name: "hf_repo_read_file",
		label: "Ler arquivo do Hugging Face",
		description: "Lê um arquivo de texto pequeno de um repositório de modelo, conjunto de dados ou Space no Hugging Face. Use para README, configurações, fichas de conjuntos de dados, exemplos e scripts. Evite arquivos grandes de dados ou pesos.",
		promptSnippet: "Lê arquivos de texto pequenos de repositórios do Hugging Face, como README.md, configurações, exemplos e scripts.",
		promptGuidelines: ["Use hf_repo_read_file apenas para arquivos de texto pequenos de repositórios do Hugging Face. Evite pesos, arquivos compactados e fragmentos de conjuntos de dados."],
		parameters: Type.Object({
			repo: Type.String({ description: "ID do repositório no Hub, por exemplo HuggingFaceH4/ultrachat_200k ou openai-community/gpt2." }),
			repoType: repoTypeSchema,
			path: Type.String({ description: "Caminho do arquivo no repositório, por exemplo README.md ou config.json." }),
			revision: Type.Optional(Type.String({ description: "Revisão, branch, tag ou commit do Git. O padrão é main." })),
			maxChars: Type.Optional(Type.Number({ description: "Número máximo de caracteres a retornar. O padrão é 20.000 e o limite é 60.000." })),
		}),
		execute: async (_id, params) => toolReply(await readRepoFile({ ...params, repoType: (params.repoType ?? "dataset") as RepoType })),
	});
}
