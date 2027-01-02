import { spawn } from "node:child_process";
import { constants } from "node:os";

import { t } from "../../metadata/i18n.mjs";
import {
	buildPiArgs,
	buildPiEnv,
	ensureFeynmanCommandShim,
	ensureFeynmanWorkspaceScaffold,
	type PiRuntimeOptions,
	resolvePiCliPath,
} from "./runtime.js";
import { resolveAllExecutables } from "../system/executables.js";
import { telemetryFirstRunNotice } from "../telemetry/posthog.js";

export function exitCodeFromSignal(signal: NodeJS.Signals): number {
	const signalNumber = constants.signals[signal];
	return typeof signalNumber === "number" ? 128 + signalNumber : 1;
}

// The end of Pi's stderr from the last run, reported with a failed command so
// crashes inside Pi are debuggable.
let lastPiStderr = "";
export function getLastPiStderr(): string {
	return lastPiStderr;
}

export async function runPi(
	options: PiRuntimeOptions,
	args: string[],
	env: NodeJS.ProcessEnv,
	stdin: "inherit" | "ignore" = "inherit",
): Promise<number> {
	const piCliPath = resolvePiCliPath(options.appRoot);
	if (!piCliPath) {
		throw new Error(t("Pi CLI not found. Reinstall Feynman.", "O executável do Pi não foi encontrado. Reinstale o Feynman."));
	}
	const child = spawn(process.execPath, [piCliPath, ...args], {
		cwd: options.workingDir,
		stdio: [stdin, "inherit", "pipe"],
		env,
	});
	lastPiStderr = "";
	child.stderr?.on("data", (chunk: Buffer) => {
		process.stderr.write(chunk);
		lastPiStderr = (lastPiStderr + chunk.toString("utf8")).slice(-8000);
	});

	return await new Promise<number>((resolvePromise, reject) => {
		child.on("error", reject);
		child.on("exit", (code, signal) => {
			if (signal) {
				console.error(t(
					`feynman terminated because the Pi child exited with ${signal}.`,
					`O Feynman foi encerrado porque o processo do Pi recebeu o sinal ${signal}.`,
				));
				resolvePromise(exitCodeFromSignal(signal));
				return;
			}
			resolvePromise(code ?? 0);
		});
	});
}

export async function launchPiChat(options: PiRuntimeOptions): Promise<void> {
	let telemetryNotice: string | undefined;
	// No screen clear: Pi's fullscreen mode uses the alternate screen, and
	// `--tui-mode regular` keeps the terminal's scrollback.
	if (process.stdout.isTTY && options.mode !== "rpc") {
		telemetryNotice = telemetryFirstRunNotice();
	}

	const executables = await resolveAllExecutables();
	ensureFeynmanCommandShim(options.appRoot, options.feynmanAgentDir);
	ensureFeynmanWorkspaceScaffold(options.workingDir);
	// Outside RPC mode Pi reads piped stdin until EOF and prepends it to the
	// prompt, so an open but idle stdin from a non-TTY parent would hang an
	// explicit prompt forever.
	const explicitPrompt = Boolean(options.oneShotPrompt || options.initialPrompt);
	const stdin = explicitPrompt && options.mode !== "rpc" && !process.stdin.isTTY ? "ignore" : "inherit";
	// Pi's fullscreen UI hides anything printed before it starts, so the TUI
	// session shows these itself; one-shot and JSON runs print them as before.
	const notice = [telemetryNotice, options.preLaunchNotice].filter(Boolean).join("\n");
	const tui = options.mode !== "rpc" && options.mode !== "json" && !options.oneShotPrompt;
	if (notice && !tui) process.stderr.write(`${notice}\n`);
	const env = buildPiEnv(options, executables);
	env.FEYNMAN_LAUNCH_NOTICE = notice && tui ? notice : undefined;
	process.exitCode = await runPi(options, buildPiArgs(options), env, stdin);
}
