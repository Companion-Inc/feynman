import { spawnSync } from "node:child_process";

import { t } from "../../metadata/i18n.mjs";
import { BREW_FALLBACK_PATHS, PANDOC_FALLBACK_PATHS, resolveExecutable } from "../system/executables.js";

export type PreviewSetupResult =
	| { status: "ready"; message: string }
	| { status: "installed"; message: string }
	| { status: "manual"; message: string };

export function setupPreviewDependencies(): PreviewSetupResult {
	const pandocPath = resolveExecutable("pandoc", PANDOC_FALLBACK_PATHS);
	if (pandocPath) {
		return { status: "ready", message: t(`pandoc already installed at ${pandocPath}`, `Pandoc já instalado em ${pandocPath}`) };
	}

	if (process.platform === "darwin") {
		const brewPath = resolveExecutable("brew", BREW_FALLBACK_PATHS);
		if (brewPath) {
			const result = spawnSync(brewPath, ["install", "pandoc"], { stdio: "inherit" });
			if (result.status !== 0) {
				throw new Error(t("Failed to install pandoc via Homebrew.", "Falha ao instalar o Pandoc pelo Homebrew."));
			}
			return { status: "installed", message: t("Preview dependency installed: pandoc", "Dependência de pré-visualização instalada: Pandoc") };
		}
	}

	if (process.platform === "win32") {
		const wingetPath = resolveExecutable("winget");
		if (wingetPath) {
			const result = spawnSync(wingetPath, ["install", "--id", "JohnMacFarlane.Pandoc", "-e"], { stdio: "inherit" });
			if (result.status === 0) {
				return { status: "installed", message: t("Preview dependency installed: pandoc (via winget)", "Dependência de pré-visualização instalada: Pandoc (via winget)") };
			}
		}
	}

	if (process.platform === "linux") {
		const aptPath = resolveExecutable("apt-get");
		if (aptPath) {
			const result = spawnSync(aptPath, ["install", "-y", "pandoc"], { stdio: "inherit" });
			if (result.status === 0) {
				return { status: "installed", message: t("Preview dependency installed: pandoc (via apt)", "Dependência de pré-visualização instalada: Pandoc (via apt)") };
			}
		}
	}

	return {
		status: "manual",
		message: t(
			"pandoc is required for preview support. Install it manually and rerun `feynman --doctor`.",
			"A pré-visualização exige o Pandoc. Instale-o manualmente e execute `feynman --doctor` novamente.",
		),
	};
}
