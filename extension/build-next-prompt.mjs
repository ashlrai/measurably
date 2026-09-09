#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(extensionDirectory, "..");
const canonicalPath = path.join(repositoryRoot, "src/lib/prompt-intelligence/next-runtime.js");
const outputPath = path.join(extensionDirectory, "next-prompt-engine.js");

export function generateBrowserRuntime(source) {
  const runtime = source
    .replace(/^\/\/ @ts-check\s*/u, "")
    .replace(/export const /gu, "const ")
    .replace(/export function /gu, "function ");

  return `/**
 * GENERATED FILE - DO NOT EDIT DIRECTLY.
 * Source: src/lib/prompt-intelligence/next-runtime.js
 * Run: node extension/build-next-prompt.mjs
 */
(function () {
  "use strict";

${runtime.trimEnd()}

  var api = Object.freeze({
    NEXT_CONTEXT_SCHEMA: NEXT_CONTEXT_SCHEMA,
    NEXT_SUGGESTION_SCHEMA: NEXT_SUGGESTION_SCHEMA,
    MAX_NEXT_CONTEXT_BYTES: MAX_NEXT_CONTEXT_BYTES,
    MAX_NEXT_USER_TURN_BYTES: MAX_NEXT_USER_TURN_BYTES,
    MAX_NEXT_ASSISTANT_TURN_BYTES: MAX_NEXT_ASSISTANT_TURN_BYTES,
    NEXT_PROMPT_REASON_IDS: NEXT_PROMPT_REASON_IDS,
    parseNextPromptContext: parseNextPromptContext,
    suggestNextPrompt: suggestNextPrompt,
  });
  if (typeof globalThis !== "undefined") globalThis.MeasurablyNextPromptEngine = api;
  if (typeof self !== "undefined") self.MeasurablyNextPromptEngine = api;
})();
`;
}

const generated = generateBrowserRuntime(fs.readFileSync(canonicalPath, "utf8"));
if (process.argv.includes("--check")) {
  const existing = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, "utf8") : "";
  if (existing !== generated) {
    console.error("extension/next-prompt-engine.js is stale; run node extension/build-next-prompt.mjs");
    process.exitCode = 1;
  }
} else {
  fs.writeFileSync(outputPath, generated);
}
