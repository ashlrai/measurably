import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { CLI_VERSION } from "../package-metadata.js";

const here = dirname(fileURLToPath(import.meta.url));
const cliRoot = join(here, "..", "..");
const cliPath = join(cliRoot, "bin", "measurably.js");
const packageVersion = JSON.parse(readFileSync(join(cliRoot, "package.json"), "utf8")).version;

test("version flags print only the installed package version", () => {
  assert.equal(CLI_VERSION, packageVersion);
  for (const flag of ["--version", "-v"]) {
    const output = execFileSync(process.execPath, [cliPath, flag], { encoding: "utf8" });
    assert.equal(output, `${packageVersion}\n`);
  }
});

test("version rejects extra arguments with a content-free error", () => {
  const result = spawnSync(process.execPath, [cliPath, "--version", "private-value"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "measurably_version_error: invalid_arguments\n");
  assert.doesNotMatch(result.stderr, /private-value/);
});
