export const SCIENCE_DB_SCHEMA = "feynman.scienceDatabaseSearch.v1";
export const SCIENCE_DB_USER_AGENT = "feynman-science-database-search/1.0 (https://github.com/Companion-Inc/feynman)";
export const REQUEST_TIMEOUT_MS = 25_000;
export const DEFAULT_LIMIT = 5;
export const MAX_LIMIT = 20;

export const formatText = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value, null, 2));

export const recordValue = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export const arrayValue = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const listValue = (value: unknown): unknown[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

export const stringValue = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim() ? value.trim() : undefined;

export const scalarString = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim()
		? value.trim()
		: typeof value === "number" && Number.isFinite(value)
			? String(value)
			: undefined;

export const numberValue = (value: unknown): number | undefined => {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
	return undefined;
};

export const booleanValue = (value: string | undefined): boolean | undefined =>
	value === undefined ? undefined : /^(true|1|yes)$/i.test(value) ? true : /^(false|0|no)$/i.test(value) ? false : undefined;

export const safeLimit = (value: number | undefined, fallback = DEFAULT_LIMIT, max = MAX_LIMIT): number =>
	!Number.isFinite(value) || value === undefined ? fallback : Math.max(1, Math.min(Math.floor(value), max));

export function cleanQuery(query: string, message = "Science database search requires a non-empty query."): string {
	const clean = query.trim();
	if (!clean) throw new Error(message);
	return clean;
}

export const doiUrl = (doi: string | undefined): string | undefined => (doi ? `https://doi.org/${doi}` : undefined);

const DOI_QUERY_RE = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i;

// Accepts a DOI as copied from links and prose: percent-encoded in a doi.org URL or ending a sentence.
export function parseDoiQuery(query: string): string | undefined {
	const trimmed = query.trim();
	const normalized = /^https?:/i.test(trimmed)
		? (() => {
			try {
				return decodeURIComponent(trimmed);
			} catch {
				return trimmed.replace(/%[0-9a-f]{2}/gi, (code) => String.fromCharCode(parseInt(code.slice(1), 16)));
			}
		})()
		: trimmed;
	const doi = DOI_QUERY_RE.exec(normalized)?.[1]?.replace(/[.,;]+$/, "");
	return doi && /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : undefined;
}

export const prune = <T extends Record<string, unknown>>(record: T): Record<string, unknown> =>
	Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));

export function truncateText(value: string | undefined, limit: number, ellipsis = "..."): string | undefined {
	if (!value) return undefined;
	const clean = value.replace(/\s+/g, " ").trim();
	return clean.length > limit ? `${clean.slice(0, limit).trimEnd()}${ellipsis}` : clean;
}

export function parseKeyValueQuery(query: string): { flags: Record<string, string>; text: string } {
	const flags: Record<string, string> = {};
	const textParts: string[] = [];
	for (const part of query.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []) {
		const match = part.match(/^([a-z_]+)=(.+)$/i);
		if (match?.[1] && match[2] !== undefined) flags[match[1].toLowerCase()] = match[2].replace(/^"|"$/g, "");
		else textParts.push(part);
	}
	return { flags, text: textParts.join(" ").replace(/^"|"$/g, "").trim() };
}

const IMF_FIXDATE_RE =
	/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export function parseRetryAfterMs(header: string | null): number | undefined {
	const trimmed = header?.trim();
	if (!trimmed) return undefined;
	const seconds = Number(trimmed);
	if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined;
	// Retry-After also permits an HTTP-date (RFC 9110 §10.2.3).
	// Restrict to IMF-fixdate and reject calendar overflows (for example "31 Feb")
	// so Date.parse does not accept loose non-HTTP formats like "2026-12-30".
	if (!IMF_FIXDATE_RE.test(trimmed)) return undefined;
	const timestamp = Date.parse(trimmed);
	if (!Number.isFinite(timestamp) || new Date(timestamp).toUTCString().slice(5) !== trimmed.slice(5)) return undefined;
	return Math.max(0, timestamp - Date.now());
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function withTimeout<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await run(controller.signal);
	} finally {
		clearTimeout(timeout);
	}
}
