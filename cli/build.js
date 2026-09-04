#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cliDirectory = dirname(fileURLToPath(import.meta.url));
const root = join(cliDirectory, "..");
const checkOnly = process.argv.slice(2).includes("--check");
const unknownFlags = process.argv.slice(2).filter((flag) => flag !== "--check");
const normalizeEol = (value) => value.replace(/\r\n/g, "\n");

if (unknownFlags.length > 0) {
  console.error("Unknown build option.");
  process.exit(2);
}

// The existing CLI scorer has a stable numeric-dimension contract and is not
// regenerated from the browser engine. This build only syncs runtimes designed
// to be byte-identical across web and terminal consumers.
const targets = [
  {
    source: join(root, "src", "lib", "prompt-intelligence", "rules-runtime.js"),
    destination: join(cliDirectory, "lib", "prompt-actions.js"),
    render(content) {
      return `// Generated from src/lib/prompt-intelligence/rules-runtime.js.\n${content.trimEnd()}\n`;
    },
  },
  {
    source: join(root, "src", "lib", "prompt-intelligence", "next-runtime.js"),
    destination: join(cliDirectory, "lib", "prompt-intelligence.js"),
    render(content) {
      return `// Generated from src/lib/prompt-intelligence/next-runtime.js.\n${content.trimEnd()}\n`;
    },
  },
];

mkdirSync(join(cliDirectory, "lib"), { recursive: true });

const stale = [];
for (const target of targets) {
  if (!existsSync(target.source)) {
    console.error("Required CLI source is missing.");
    process.exit(1);
  }

  const expected = target.render(normalizeEol(readFileSync(target.source, "utf8")));
  if (checkOnly) {
    const current = existsSync(target.destination)
      ? normalizeEol(readFileSync(target.destination, "utf8"))
      : null;
    if (current !== expected) stale.push(target.destination);
  } else {
    writeFileSync(target.destination, expected);
  }
}

if (stale.length > 0) {
  console.error("Generated CLI files are stale. Run: npm --prefix cli run build");
  process.exit(1);
}

console.log(checkOnly ? "CLI generated files are current." : "CLI generated files updated.");
