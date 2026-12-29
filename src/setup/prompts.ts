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

// Only arrow keys move selections; h/j/k/l must not hijack typed input.
for (const key of ["h", "j", "k", "l"]) clackSettings.aliases.delete(key);
SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, "↑/↓ para navegar", "Enter para confirmar");
MULTISELECT_INSTRUCTIONS.splice(0, MULTISELECT_INSTRUCTIONS.length, "↑/↓ para navegar", "Espaço para selecionar", "Enter para confirmar");

export class SetupCancelledError extends Error {
	constructor(message = "configuração cancelada") {
		super(message);
		this.name = "SetupCancelledError";
	}
}

export type PromptSelectOption<T = string> = { value: T; label: string; hint?: string };

export function nonInteractiveTerminalMessage(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
	return [
		"O comando feynman setup exige um terminal interativo.",
		platform === "win32" && env.MSYSTEM
			? "O Node.js não consegue ler respostas na janela padrão do Git Bash. Execute `winpty feynman setup` ou use o PowerShell ou o Windows Terminal."
			: "Execute o comando diretamente em uma janela do terminal, sem usar scripts ou agentes de programação com IA.",
		"Para pular as perguntas, defina a variável da chave de API do provedor (por exemplo, OPENAI_API_KEY ou ANTHROPIC_API_KEY) e execute `feynman model set <provedor/modelo>`.",
	].join("\n");
}

export function noModelMessage(promptGiven = false): string {
	return [
		"Nenhum modelo configurado. O Feynman ainda não pode responder.",
		"Entre com `feynman model login` ou defina ANTHROPIC_API_KEY ou OPENAI_API_KEY. Depois, execute feynman novamente.",
		...(promptGiven ? ["Sua pergunta não foi enviada."] : []),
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
		: "As chaves de API contêm apenas letras, números e símbolos ASCII. Confira o idioma do teclado e cole a chave novamente.";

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
	return guardCancelled(await clackSelect({ message: question, options: options.map(({ value, label, hint }) => ({ value, label, hint })) as Option<T>[], initialValue, signal }));
}

export async function promptChoice(question: string, choices: string[], defaultIndex = 0): Promise<number> {
	return promptSelect(question, choices.map((label, value) => ({ value, label })), Math.max(0, Math.min(defaultIndex, choices.length - 1)));
}

export async function promptConfirm(question: string, initialValue = true): Promise<boolean> {
	ensureInteractiveTerminal();
	return guardCancelled(await clackConfirm({ message: question, initialValue, active: "Sim (y)", inactive: "Não (n)" }));
}

export async function promptMultiSelect<T>(question: string, options: PromptSelectOption<T>[], initialValues: T[] = []): Promise<T[]> {
	ensureInteractiveTerminal();
	return guardCancelled(
		await clackMultiselect({ message: question, options: options.map(({ value, label, hint }) => ({ value, label, hint })) as Option<T>[], initialValues, required: false }),
	);
}
