#!/usr/bin/env node

/**
 * Simple build script for Measurably CLI.
 * Copies and bundles the scoring engine from the extension into lib/,
 * ensuring the CLI is self-contained with no external dependencies.
 */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

// Copy scoring engine from extension to CLI lib
const extensionScorer = join(root, "extension", "scoring-engine.js");
const cliScorer = join(__dirname, "lib", "scoring-engine.js");

if (existsSync(extensionScorer)) {
  let content = readFileSync(extensionScorer, "utf-8");

  // The extension scoring engine uses `self.PromptScorer`, convert to ESM export
  // Check if already converted
  if (!content.includes("export function scorePrompt")) {
    // Wrap for Node.js ESM compatibility
    content += `\n// ESM export for CLI\nexport const scorePrompt = self.PromptScorer?.scorePrompt ?? (() => { throw new Error("Scorer not loaded"); });\n`;
  }

  writeFileSync(cliScorer, content);
  console.log("✓ Scoring engine synced from extension");
} else {
  console.log("⚠ Extension scoring engine not found, using existing CLI copy");
}

console.log("✓ Build complete");
