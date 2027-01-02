export type FeynmanLanguage = "en" | "pt-BR";

export type ResolveLanguageOptions = {
	override?: string;
	env?: NodeJS.ProcessEnv;
	settingsPath?: string;
};

export declare const SUPPORTED_LANGUAGES: readonly FeynmanLanguage[];
export declare const DEFAULT_LANGUAGE: FeynmanLanguage;
export declare const LANGUAGE_LABELS: Record<FeynmanLanguage, string>;

export declare function normalizeLanguage(value: string | undefined): FeynmanLanguage | undefined;
export declare function resolveLanguageSettingsPath(env?: NodeJS.ProcessEnv): string;
export declare function readConfiguredLanguage(settingsPath?: string): FeynmanLanguage | undefined;
export declare function resolveActiveLanguage(options?: ResolveLanguageOptions): FeynmanLanguage;
export declare function setConfiguredLanguage(settingsPath: string, language: FeynmanLanguage | undefined): FeynmanLanguage;
export declare function t<T = string>(en: T, ptBR: T, lang?: FeynmanLanguage): T;
export declare function getAgentLanguageInstruction(lang?: FeynmanLanguage): string | undefined;
export declare function onLanguageChange(listener: (lang: FeynmanLanguage) => void): () => void;
export declare function notifyLanguageChange(lang?: FeynmanLanguage): void;
