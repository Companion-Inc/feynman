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
					? " Set HF_TOKEN (or HUGGINGFACE_HUB_TOKEN) for authenticated access and higher rate limits."
					: "";
				throw new Error(`${errorPrefix}: ${response.status} ${response.statusText}${suffix}`);
			}
			return response;
		} catch (error) {
			if (error instanceof Error && error.name === "AbortError") {
				throw new Error(`Hugging Face did not respond within ${REQUEST_TIMEOUT_MS / 1000} s. Retry, or set HF_TOKEN if rate-limited.`);
			}
			throw error;
		}
	}
	throw new Error(`${errorPrefix}: retry limit exceeded`);
}

async function datasetInfo(dataset: string): Promise<unknown> {
	const encoded = encodeRepoId(dataset.trim());
	const record = recordValue(await (await fetchWithTimeoutAndRetry(`${HF_API_BASE}/datasets/${encoded}`, "Hugging Face request failed")).json());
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
	const data = await (await fetchWithTimeoutAndRetry(`${HF_API_BASE}/${API_SEGMENT[params.repoType]}/${encoded}/tree/${revision}${pathSuffix}?${query}`, "Hugging Face request failed")).json();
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
		throw new Error(`Refusing to read likely large or binary Hugging Face file: ${cleanPath}`);
	}
	const url = `${HF_BASE}/${RESOLVE_PREFIX[params.repoType]}${encoded}/resolve/${revision}/${cleanPath.split("/").map(encodeURIComponent).join("/")}`;
	const response = await fetchWithTimeoutAndRetry(url, "Hugging Face file read failed");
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
		content: text.length <= maxChars ? text : `${text.slice(0, maxChars)}\n\n[truncated: ${text.length - maxChars} chars omitted]`,
		url,
	};
}

const toolReply = (result: unknown) => ({ content: [{ type: "text" as const, text: formatText(result) }], details: result });

export function registerHuggingFaceTools(pi: Pick<ExtensionAPI, "registerTool">): void {
	const repoTypeSchema = Type.Optional(
		Type.Union([Type.Literal("model"), Type.Literal("dataset"), Type.Literal("space")], { description: "Hub repository type. Defaults to dataset." }),
	);
	pi.registerTool({
		name: "hf_dataset_info",
		label: "HF Dataset Info",
		description: "Inspect Hugging Face dataset metadata, tags, card data, dataset_info features, splits, and sibling files. Uses HF_TOKEN or HUGGINGFACE_HUB_TOKEN when set.",
		promptSnippet: "Inspect Hugging Face dataset metadata, features, splits, tags, access status, and sibling files.",
		promptGuidelines: [
			"Use hf_dataset_info before calling a Hugging Face dataset usable in an ML recipe or replication plan.",
			"Treat hf_dataset_info feature and split details as evidence; if they are missing, mark schema or availability as unverified.",
		],
		parameters: Type.Object({ dataset: Type.String({ description: "Dataset repo id, for example HuggingFaceH4/ultrachat_200k." }) }),
		execute: async (_id, params) => toolReply(await datasetInfo(params.dataset)),
	});
	pi.registerTool({
		name: "hf_repo_files",
		label: "HF Repo Files",
		description: "List files in a Hugging Face model, dataset, or Space repo. Use this before reading files so large artifacts can be avoided.",
		promptSnippet: "List files in a Hugging Face model, dataset, or Space repository before reading specific small files.",
		promptGuidelines: ["Use hf_repo_files before hf_repo_read_file so large model weights, archives, and dataset shards can be avoided."],
		parameters: Type.Object({
			repo: Type.String({ description: "Hub repo id, for example HuggingFaceH4/ultrachat_200k or openai-community/gpt2." }),
			repoType: repoTypeSchema,
			revision: Type.Optional(Type.String({ description: "Git revision, branch, tag, or commit. Defaults to main." })),
			path: Type.Optional(Type.String({ description: "Optional subdirectory path." })),
			recursive: Type.Optional(Type.Boolean({ description: "Whether to list recursively. Defaults to false." })),
			limit: Type.Optional(Type.Number({ description: "Maximum file entries to return. Defaults to 200, max 1000." })),
		}),
		execute: async (_id, params) => toolReply(await repoFiles({ ...params, repoType: (params.repoType ?? "dataset") as RepoType })),
	});
	pi.registerTool({
		name: "hf_repo_read_file",
		label: "HF Read File",
		description: "Read a small text file from a Hugging Face model, dataset, or Space repo. Use for README, configs, dataset cards, examples, and scripts; avoid large data or weight files.",
		promptSnippet: "Read small text files from Hugging Face repos, such as README.md, configs, examples, and scripts.",
		promptGuidelines: ["Use hf_repo_read_file only for small text files from Hugging Face repos; do not use it for weights, archives, or dataset shards."],
		parameters: Type.Object({
			repo: Type.String({ description: "Hub repo id, for example HuggingFaceH4/ultrachat_200k or openai-community/gpt2." }),
			repoType: repoTypeSchema,
			path: Type.String({ description: "File path inside the repo, for example README.md or config.json." }),
			revision: Type.Optional(Type.String({ description: "Git revision, branch, tag, or commit. Defaults to main." })),
			maxChars: Type.Optional(Type.Number({ description: "Maximum characters to return. Defaults to 20000, max 60000." })),
		}),
		execute: async (_id, params) => toolReply(await readRepoFile({ ...params, repoType: (params.repoType ?? "dataset") as RepoType })),
	});
}
