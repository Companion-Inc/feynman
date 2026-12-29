#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MIN_NODE_VERSION = "22.22.0";
const PREFERRED_NODE_MAJOR = 24;

function parseNodeVersion(version) {
  const [major = "0", minor = "0", patch = "0"] = version.replace(/^v/, "").split(".");
  return {
    major: Number.parseInt(major, 10) || 0,
    minor: Number.parseInt(minor, 10) || 0,
    patch: Number.parseInt(patch, 10) || 0,
  };
}

function compareNodeVersions(left, right) {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  return left.patch - right.patch;
}

if (compareNodeVersions(parseNodeVersion(process.versions.node), parseNodeVersion(MIN_NODE_VERSION)) < 0) {
  const isWindows = process.platform === "win32";
  console.error(`O Feynman requer Node.js ${MIN_NODE_VERSION} ou superior (versão detectada: ${process.versions.node}).`);
  console.error(isWindows
    ? "Instale uma versão compatível do Node.js em https://nodejs.org ou use o instalador independente:"
    : `Mude para uma versão compatível do Node.js com \`nvm install ${PREFERRED_NODE_MAJOR} && nvm use ${PREFERRED_NODE_MAJOR}\` ou use o instalador independente:`);
  console.error(isWindows
    ? "irm https://feynman.is/install.ps1 | iex"
    : "curl -fsSL https://feynman.is/install | bash");
  process.exit(1);
}
const here = import.meta.dirname;

// `--version` needs only package.json; answer it without loading the CLI.
if (process.argv.length === 3 && (process.argv[2] === "--version" || process.argv[2] === "-v")) {
  const { readFileSync } = await import("node:fs");
  console.log(JSON.parse(readFileSync(resolve(here, "..", "package.json"), "utf8")).version);
  process.exit(0);
}

// Pi is a peer dependency, as Pi requires of extension packages, and npm skips
// peers when legacy-peer-deps is on.
try {
  import.meta.resolve("@earendil-works/pi-coding-agent");
  import.meta.resolve("@earendil-works/pi-ai");
} catch {
  console.error("O Feynman não encontrou o Pi (@earendil-works/pi-coding-agent). O npm ignora esse pacote quando legacy-peer-deps está ativo.");
  console.error("Para reinstalar, execute npm install -g @companion-ai/feynman --legacy-peer-deps=false");
  process.exit(1);
}

await import(pathToFileURL(resolve(here, "..", "dist", "index.js")).href);
