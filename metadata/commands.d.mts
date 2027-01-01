import type { FeynmanLanguage } from "./i18n.mjs";

export type PromptSpec = {
	name: string;
	description: string;
	args: string;
	section: string;
	topLevelCli: boolean;
};

export type ExtensionCommandSpec = {
	name: string;
	args: string;
	section: string;
	description: string;
	publicDocs: boolean;
};

export type LivePackageCommandSpec = {
	name: string;
	usage: string;
	description?: string;
};

export type LivePackageCommandGroup = {
	title: string;
	commands: LivePackageCommandSpec[];
};

export type LivePackageToolSpec = {
	name: string;
	description?: string;
};

export type LivePackageToolGroup = {
	title: string;
	tools: LivePackageToolSpec[];
};

export type CliCommand = {
	usage: string;
	description: string;
};

export type CliCommandSection = {
	title: string;
	commands: CliCommand[];
};

export declare function readPromptSpecs(appRoot: string): PromptSpec[];
export declare const extensionCommandSpecs: ExtensionCommandSpec[];
export declare const livePackageCommandGroups: LivePackageCommandGroup[];
export declare const livePackageToolGroups: LivePackageToolGroup[];
export declare const cliCommandSections: CliCommandSection[];
export declare const legacyFlags: CliCommand[];
export declare const topLevelCommandNames: string[];

export declare function isPublicLivePackageToolName(name: string): boolean;
export declare function getLivePackageToolDescription(name: string, fallback?: string, lang?: FeynmanLanguage): string;
export declare function getLivePackageCommandGroups(lang?: FeynmanLanguage): LivePackageCommandGroup[];
export declare function getLivePackageToolGroups(lang?: FeynmanLanguage): LivePackageToolGroup[];
export declare function getHelpSectionTitle(title: string, lang?: FeynmanLanguage): string;
export declare function getWorkflowDescription(name: string, fallbackEn?: string, lang?: FeynmanLanguage): string;
export declare function getCliCommandSections(lang?: FeynmanLanguage): CliCommandSection[];
export declare function getLegacyFlags(lang?: FeynmanLanguage): CliCommand[];
export declare function formatSlashUsage(command: { name: string; args?: string }): string;
export declare function formatCliWorkflowUsage(command: { name: string; args?: string }): string;
export declare function getExtensionCommandSpec(name: string, lang?: FeynmanLanguage): ExtensionCommandSpec | undefined;
