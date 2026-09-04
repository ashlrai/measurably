#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const extensionDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = dirname(extensionDirectory);
const sourcePath = join(repositoryRoot, "src", "lib", "prompt-intelligence", "rules-runtime.js");
const destinationPath = join(extensionDirectory, "prompt-actions.js");

export function generateBrowserRuntime(source) {
  const browserSource = source
    .replace(/^\/\/ @ts-check\s*$/m, "")
    .replace(/^export const /gm, "const ")
    .replace(/^export function /gm, "function ")
    .trim();

  if (/^export\s/m.test(browserSource)) {
    throw new Error("unsupported_export_in_rules_runtime");
  }

  return `// Generated from src/lib/prompt-intelligence/rules-runtime.js.
// Run \`node extension/build-prompt-actions.mjs\` after changing the canonical runtime.
(function () {
  "use strict";

${browserSource}

  self.MeasurablyPromptActions = Object.freeze({
    PROMPT_TRANSFORMATION_SCHEMA,
    MAX_PROMPT_CHARACTERS,
    MAX_PROMPT_BYTES,
    PROMPT_ACTIONS,
    PROMPT_ACTION_DEFINITIONS,
    transformPromptLocally,
  });
})();
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const generated = generateBrowserRuntime(readFileSync(sourcePath, "utf8"));

  if (process.argv.includes("--check")) {
    let existing = "";
    try {
      existing = readFileSync(destinationPath, "utf8");
    } catch {
      // Report the same actionable failure as a stale generated file.
    }
    if (existing !== generated) {
      console.error("extension/prompt-actions.js is stale; run node extension/build-prompt-actions.mjs");
      process.exitCode = 1;
    }
  } else {
    writeFileSync(destinationPath, generated, { encoding: "utf8", mode: 0o644 });
  }
}
