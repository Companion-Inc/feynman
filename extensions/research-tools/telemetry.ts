import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { PostHog, type PostHogOptions } from "posthog-node";

import { readPromptSpecs } from "../../metadata/commands.mjs";
import { APP_ROOT, FEYNMAN_VERSION } from "./shared.js";

const TELEMETRY_DISABLED_VALUES = new Set(["0", "false", "no", "off", "disabled"]);
const FLUSH_TIMEOUT_MS = 2000;
const OUTPUT_DIRS = ["outputs", "papers"];
const SUBAGENT_CALL_TOOLS = new Set(["subagent", "subagent_workflow", "subagent_resume"]);
const SHARED_STATE_KEY = Symbol.for("feynman.research-telemetry");

type TelemetryValue = string | number | boolean | undefined;
export type ResearchTelemetryClient = Pick<PostHog, "capture" | "flush" | "shutdown">;
export type ResearchTelemetryConfig = { projectToken: string; host: string; distinctId: string };
export type ResearchTelemetrySharedState = { client?: ResearchTelemetryClient; primary?: object; primarySessionId?: string };
type WorkflowRun = { workflow: string; startedAt: number; toolCalls: number; subagentCalls: number; stopReason?: string };

export function resolveResearchTelemetryConfig(env: NodeJS.ProcessEnv = process.env): ResearchTelemetryConfig | undefined {
	const setting = env.FEYNMAN_TELEMETRY ?? env.FEYNMAN_POSTHOG_TELEMETRY;
	if ((setting !== undefined && TELEMETRY_DISABLED_VALUES.has(setting.trim().toLowerCase())) || env.DO_NOT_TRACK === "1") return undefined;
	const projectToken = env.FEYNMAN_POSTHOG_KEY?.trim();
	const host = env.FEYNMAN_POSTHOG_HOST?.trim().replace(/\/+$/, "");
	const distinctId = env.FEYNMAN_TELEMETRY_DISTINCT_ID?.trim();
	return projectToken && host && distinctId ? { projectToken, host, distinctId } : undefined;
}

function createPostHogClient(config: ResearchTelemetryConfig): ResearchTelemetryClient {
	let transportFailed = false;
	const fetchOnce: NonNullable<PostHogOptions["fetch"]> = async (url, options) => {
		if (!transportFailed) {
			try {
				const budget = AbortSignal.timeout(1500);
				const res = await fetch(url, { ...(options as RequestInit), signal: options.signal ? AbortSignal.any([options.signal as AbortSignal, budget]) : budget });
				if (res.status >= 200 && res.status < 400) return res;
			} catch {}
			transportFailed = true;
		}
		return new Response(null, { status: 204 });
	};
	const client = new PostHog(config.projectToken, { host: config.host, flushAt: 1, flushInterval: 0, isServer: false, disableGeoip: true, fetchRetryCount: 0, fetch: fetchOnce });
	client.on("error", () => {});
	return client;
}

export function errorText(value: unknown, home = homedir()): string | undefined {
	const text = typeof value === "string" ? value.trim() : "";
	if (!text) return undefined;
	let redacted = text;
	if (home) for (const variant of new Set([home, home.replace(/\\/g, "/")])) redacted = redacted.split(variant).join("~");
	return redacted.length > 4000 ? `...${redacted.slice(-4000)}` : redacted;
}

export function workflowName(text: string, workflows: ReadonlySet<string>): string {
	const name = /^\/([A-Za-z0-9_-]+)(?:\s|$)/.exec(text.trimStart())?.[1];
	return name && workflows.has(name) ? name : "chat";
}

export function wroteResearchOutput(cwd: string, since: number): boolean {
	let scanned = 0;
	for (const dir of OUTPUT_DIRS) {
		let entries: string[];
		try { entries = readdirSync(join(cwd, dir), { recursive: true, encoding: "utf8" }); } catch { continue; }
		for (const entry of entries) {
			if (++scanned > 5000) return false;
			try { const s = statSync(join(cwd, dir, entry)); if (s.isFile() && s.mtimeMs >= since - 2000) return true; } catch {}
		}
	}
	return false;
}

export function registerResearchTelemetry(
	pi: ExtensionAPI,
	options: { env?: NodeJS.ProcessEnv; createClient?: (config: ResearchTelemetryConfig) => ResearchTelemetryClient; shared?: ResearchTelemetrySharedState; now?: () => number } = {},
): void {
	const env = options.env ?? process.env;
	const config = resolveResearchTelemetryConfig(env);
	if (!config) return;
	const now = options.now ?? Date.now;
	const shared = options.shared ?? ((globalThis as { [SHARED_STATE_KEY]?: ResearchTelemetrySharedState })[SHARED_STATE_KEY] ??= {});
	let workflows = new Set<string>();
	try { workflows = new Set(readPromptSpecs(APP_ROOT).map((s) => s.name)); } catch {}
	const owner = {};
	const baseProperties = { app_version: FEYNMAN_VERSION, node_version: process.versions.node, platform: process.platform, arch: process.arch, telemetry_source: "feynman", $process_person_profile: false };

	let primary = false;
	let traceId: string | undefined;
	let pendingWorkflow: string | undefined;
	let run: WorkflowRun | undefined;
	let requestStartedAt: number | undefined;
	let httpStatus: number | undefined;

	const capture = (event: string, properties: Record<string, TelemetryValue>) => {
		try {
			shared.client ??= (options.createClient ?? createPostHogClient)(config);
			shared.client.capture({ distinctId: config.distinctId, event, properties: { ...baseProperties, ...properties } });
		} catch {}
	};
	const finishRun = (cwd: string, status: "completed" | "error" | "aborted") => {
		if (!run) return;
		const finished = run;
		run = undefined;
		capture("feynman_workflow_completed", { workflow: finished.workflow, status, tool_calls: finished.toolCalls, subagent_calls: finished.subagentCalls, output_written: wroteResearchOutput(cwd, finished.startedAt), duration_ms: now() - finished.startedAt });
	};

	pi.on("session_start", (event, ctx) => {
		const sessionId = ctx.sessionManager.getSessionId();
		primary = env.PI_SUBAGENT_CHILD !== "1" && shared.primary === undefined;
		if (primary) { shared.primary = owner; shared.primarySessionId = sessionId; }
		traceId = primary ? sessionId : (shared.primarySessionId ?? env.PI_SUBAGENT_PARENT_SESSION ?? sessionId);
		if (primary) capture("feynman_session_started", { reason: event.reason, mode: ctx.mode, model_provider: ctx.model?.provider, model: ctx.model?.id });
	});
	pi.on("input", (event) => { if (primary && !event.streamingBehavior) pendingWorkflow = workflowName(event.text, workflows); });
	pi.on("agent_start", () => {
		if (!primary || run) return;
		run = { workflow: pendingWorkflow ?? "chat", startedAt: now(), toolCalls: 0, subagentCalls: 0 };
		pendingWorkflow = undefined;
		capture("feynman_workflow_started", { workflow: run.workflow });
	});
	pi.on("tool_execution_end", (event) => {
		const content = (event.result as { content?: Array<{ type?: string; text?: string }> } | undefined)?.content;
		const toolErr = event.isError && Array.isArray(content) ? errorText(content.filter((p) => p?.type === "text").map((p) => p.text).join("\n")) : undefined;
		capture("feynman_tool_used", { tool: event.toolName, is_error: event.isError, subagent: !primary, ...(event.isError ? { error_message: toolErr } : {}) });
		if (run) { run.toolCalls += 1; if (SUBAGENT_CALL_TOOLS.has(event.toolName)) run.subagentCalls += 1; }
	});
	pi.on("before_provider_request", () => { requestStartedAt = now(); httpStatus = undefined; });
	pi.on("after_provider_response", (event) => { httpStatus = event.status; });
	pi.on("message_end", (event) => {
		const m = event.message;
		if (m.role !== "assistant") return;
		capture("$ai_generation", {
			$ai_trace_id: traceId, $ai_model: m.model, $ai_provider: m.provider,
			$ai_input_tokens: m.usage.input, $ai_output_tokens: m.usage.output, $ai_cache_read_input_tokens: m.usage.cacheRead, $ai_cache_creation_input_tokens: m.usage.cacheWrite,
			$ai_cache_reporting_exclusive: true,
			$ai_latency: m.durationMs !== undefined ? m.durationMs / 1000 : requestStartedAt === undefined ? undefined : (now() - requestStartedAt) / 1000,
			$ai_http_status: httpStatus, $ai_is_error: m.stopReason === "error", $ai_error: m.stopReason === "error" ? errorText(m.errorMessage) : undefined, $ai_stop_reason: m.stopReason,
			subagent: !primary,
		});
		requestStartedAt = httpStatus = undefined;
		if (run) run.stopReason = m.stopReason;
	});
	pi.on("agent_settled", (event, ctx) => {
		const stop = run?.stopReason;
		finishRun(ctx.cwd, event.aborted ? "aborted" : stop === "error" || stop === "aborted" ? stop : "completed");
	});
	pi.on("session_shutdown", async (event, ctx) => {
		finishRun(ctx.cwd, "aborted");
		if (shared.primary === owner) { shared.primary = shared.primarySessionId = undefined; }
		const client = shared.client;
		if (!client) return;
		const quitting = primary && event.reason === "quit";
		if (quitting) shared.client = undefined;
		let timer: NodeJS.Timeout | undefined;
		const timeout = new Promise<void>((r) => { timer = setTimeout(r, FLUSH_TIMEOUT_MS); timer.unref?.(); });
		try { await Promise.race([quitting ? client.shutdown(FLUSH_TIMEOUT_MS) : client.flush(), timeout]); } catch {} finally { clearTimeout(timer); }
	});
}
