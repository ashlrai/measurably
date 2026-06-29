#!/usr/bin/env node
/**
 * Dual build: ESM + CommonJS output.
 *
 * Uses Node's built-in child_process to run tsc for ESM, then
 * post-processes the output to create CJS equivalents.
 *
 * Run: node build.mjs
 */

import { execSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// ---------------------------------------------------------------------------
// 1. Build ESM (using tsc)
// ---------------------------------------------------------------------------
console.log("Building ESM…");
execSync("npx tsc --project tsconfig.json", { stdio: "inherit", cwd: __dirname });

// ---------------------------------------------------------------------------
// 2. Build CJS — transform ESM output to CommonJS
// ---------------------------------------------------------------------------
console.log("Building CJS…");

const esmDir = join(__dirname, "dist/esm");
const cjsDir = join(__dirname, "dist/cjs");

mkdirSync(cjsDir, { recursive: true });

/**
 * Recursively transform .js files from ESM → CJS.
 * Transforms:
 *   import X from "…"   → const X = require("…")
 *   import { X } from   → const { X } = require(…)
 *   export { X }        → module.exports = { X }
 *   export default X    → module.exports.default = X
 */
function transformFile(src, dest) {
  let code = readFileSync(src, "utf8");

  // Rewrite .js imports to .cjs for CJS
  code = code.replace(
    /from\s+["'](\.[^"']+)\.js["']/g,
    (_, p) => `from "${p}.cjs"`
  );
  code = code.replace(
    /require\(["'](\.[^"']+)\.js["']\)/g,
    (_, p) => `require("${p}.cjs")`
  );

  // Convert named imports: import { X, Y } from "z" → const { X, Y } = require("z")
  code = code.replace(
    /^import\s+\{([^}]+)\}\s+from\s+(["'][^"']+["']);?/gm,
    (_, names, mod) => `const {${names}} = require(${mod});`
  );

  // Convert default imports: import X from "z" → const X = require("z").default ?? require("z")
  code = code.replace(
    /^import\s+(\w+)\s+from\s+(["'][^"']+["']);?/gm,
    (_, name, mod) => `const ${name} = require(${mod});`
  );

  // Convert star imports: import * as X from "z" → const X = require("z")
  code = code.replace(
    /^import\s+\*\s+as\s+(\w+)\s+from\s+(["'][^"']+["']);?/gm,
    (_, name, mod) => `const ${name} = require(${mod});`
  );

  // Convert side-effect imports: import "z" → require("z")
  code = code.replace(
    /^import\s+(["'][^"']+["']);?/gm,
    (_, mod) => `require(${mod});`
  );

  // Convert named exports: export { X, Y } → already handled by tsc output
  // Convert export * from "z" → module.exports = { ...module.exports, ...require("z") }
  code = code.replace(
    /^export\s+\*\s+from\s+(["'][^"']+["']);?/gm,
    (_, mod) => `Object.assign(exports, require(${mod}));`
  );

  // Add "use strict" + module.exports at top for CJS compatibility
  if (!code.startsWith('"use strict"')) {
    code = `"use strict";\n` + code;
  }

  writeFileSync(dest, code, "utf8");
}

function processDir(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const srcPath = join(src, entry);
    const destPath = join(dest, entry.replace(/\.js$/, ".cjs"));
    if (statSync(srcPath).isDirectory()) {
      processDir(srcPath, join(dest, entry));
    } else if (entry.endsWith(".js")) {
      transformFile(srcPath, destPath);
    }
  }
}

processDir(esmDir, cjsDir);

// ---------------------------------------------------------------------------
// 3. Write CJS package.json marker
// ---------------------------------------------------------------------------
writeFileSync(
  join(cjsDir, "package.json"),
  JSON.stringify({ type: "commonjs" }, null, 2)
);

console.log("Build complete:");
console.log("  ESM  → dist/esm/");
console.log("  CJS  → dist/cjs/");
console.log("  Types→ dist/types/");
