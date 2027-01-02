import {
	type CANCEL_SYMBOL,
	confirm as clackConfirm,
	intro as clackIntro,
	isCancel,
	MULTISELECT_INSTRUCTIONS,
	multiselect as clackMultiselect,
	outro as clackOutro,
	password as clackPassword,
	SELECT_INSTRUCTIONS,
	select as clackSelect,
	settings as clackSettings,
	text as clackText,
	type Option,
} from "@clack/prompts";

import { resolveActiveLanguage, t } from "../../metadata/i18n.mjs";

// Only arrow keys move selections; h/j/k/l must not hijack typed input.
for (const key of ["h", "j", "k", "l"]) clackSettings.aliases.delete(key);

function syncPromptInstructions(): void {
	const lang = resolveActiveLanguage();
	SELECT_INSTRUCTIONS.splice(
		0,
		SELECT_INSTRUCTIONS.length,
		...t(
			["↑/↓ to move", "Enter to confirm"],
			["↑/↓ para navegar", "Enter para confirmar"],
			lang,
		),
	);
	MULTISELECT_INSTRUCTIONS.splice(
		0,
		MULTISELECT_INSTRUCTIONS.length,
		...t(
			["↑/↓ to move", "Space to select", "Enter to confirm"],
			["↑/↓ para navegar", "Espaço para selecionar", "Enter para confirmar"],
			lang,
		),
	);
}

export class SetupCancelledError extends Error {
	constructor(message = t("setup cancelled", "configuração cancelada")) {
		super(message);
		this.name = "SetupCancelledError";
	}
}

export type PromptSelectOption<T = string> = { value: T; label: string; hint?: string };

export function nonInteractiveTerminalMessage(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
	const lang = resolveActiveLanguage({ env });
	return [
		t("feynman setup requires an interactive terminal.", "O comando feynman setup exige um terminal interativo.", lang),
		platform === "win32" && env.MSYSTEM
			? t(
					"Git Bash's default window is not one Node can prompt in: run `winpty feynman setup`, or use PowerShell or Windows Terminal.",
					"O Node.js não consegue ler respostas na janela padrão do Git Bash. Execute `winpty feynman setup` ou use o PowerShell ou o Windows Terminal.",
					lang,
				)
			: t(
					"Run it yourself in a terminal window, not through a script or an AI coding agent.",
					"Execute o comando diretamente em uma janela do terminal, sem usar scripts ou agentes de programação com IA.",
					lang,
				),
		t(
			"To skip the prompts, set your provider's API key variable (for example OPENAI_API_KEY or ANTHROPIC_API_KEY) and run `feynman model set <provider/model>`.",
			"Para pular as perguntas, defina a variável da chave de API do provedor (por exemplo, OPENAI_API_KEY ou ANTHROPIC_API_KEY) e execute `feynman model set <provedor/modelo>`.",
			lang,
		),
	].join("\n");
}

export function noModelMessage(promptGiven = false): string {
	const lang = resolveActiveLanguage();
	return [
		t(
			"No model is set up yet, so Feynman can't answer.",
			"Nenhum modelo configurado. O Feynman ainda não pode responder.",
			lang,
		),
		t(
			"Sign in with `feynman model login`, or set ANTHROPIC_API_KEY or OPENAI_API_KEY, then run feynman again.",
			"Entre com `feynman model login` ou defina ANTHROPIC_API_KEY ou OPENAI_API_KEY. Depois, execute feynman novamente.",
			lang,
		),
		...(promptGiven ? [t("Your question was not sent.", "Sua pergunta não foi enviada.", lang)] : []),
	].join("\n");
}

export const isInteractiveTerminal = (): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY);

function ensureInteractiveTerminal(): void {
	if (!isInteractiveTerminal()) throw new Error(nonInteractiveTerminalMessage());
}

function guardCancelled<T>(value: T | typeof CANCEL_SYMBOL): T {
	if (isCancel(value)) throw new SetupCancelledError();
	return value;
}

export const validateApiKeyInput = (value: string): string | undefined =>
	/^[\x21-\x7e]*$/.test(value)
		? undefined
		: t(
				"API keys contain only ASCII letters, digits, and symbols. Check your keyboard input language and paste the key again.",
				"As chaves de API contêm apenas letras, números e símbolos ASCII. Confira o idioma do teclado e cole a chave novamente.",
			);

export async function promptIntro(title: string): Promise<void> {
	ensureInteractiveTerminal();
	clackIntro(title);
}

export async function promptOutro(message: string): Promise<void> {
	ensureInteractiveTerminal();
	clackOutro(message);
}

export async function promptText(
	question: string,
	defaultValue = "",
	placeholder?: string,
	signal?: AbortSignal,
	requiredMessage?: string,
): Promise<string> {
	ensureInteractiveTerminal();
	const value = guardCancelled(
		await clackText({
			message: question,
			initialValue: defaultValue || undefined,
			placeholder: placeholder ?? (defaultValue || undefined),
			signal,
			validate: requiredMessage ? (input) => (input?.trim() ? undefined : requiredMessage) : undefined,
		}),
	);
	return String(value ?? "").trim() || defaultValue;
}

export async function promptSecret(question: string, signal?: AbortSignal, validate?: (value: string) => string | undefined): Promise<string> {
	ensureInteractiveTerminal();
	const value = guardCancelled(
		await clackPassword({ message: question, signal, validate: validate ? (input) => validate((input ?? "").trim()) : undefined }),
	);
	return String(value ?? "").trim();
}

export async function promptSelect<T>(question: string, options: PromptSelectOption<T>[], initialValue?: T, signal?: AbortSignal): Promise<T> {
	ensureInteractiveTerminal();
	syncPromptInstructions();
	return guardCancelled(await clackSelect({ message: question, options: options.map(({ value, label, hint }) => ({ value, label, hint })) as Option<T>[], initialValue, signal }));
}

export async function promptChoice(question: string, choices: string[], defaultIndex = 0): Promise<number> {
	return promptSelect(question, choices.map((label, value) => ({ value, label })), Math.max(0, Math.min(defaultIndex, choices.length - 1)));
}

export async function promptConfirm(question: string, initialValue = true): Promise<boolean> {
	ensureInteractiveTerminal();
	const lang = resolveActiveLanguage();
	return guardCancelled(await clackConfirm({
		message: question,
		initialValue,
		active: t("Yes", "Sim (y)", lang),
		inactive: t("No", "Não (n)", lang),
	}));
}

export async function promptMultiSelect<T>(question: string, options: PromptSelectOption<T>[], initialValues: T[] = []): Promise<T[]> {
	ensureInteractiveTerminal();
	syncPromptInstructions();
	return guardCancelled(
		await clackMultiselect({ message: question, options: options.map(({ value, label, hint }) => ({ value, label, hint })) as Option<T>[], initialValues, required: false }),
	);
}
