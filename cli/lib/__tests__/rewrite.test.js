import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const cliDirectory = join(testDirectory, "..", "..");
const root = join(cliDirectory, "..");
const executable = join(cliDirectory, "bin", "measurably.js");
const golden = JSON.parse(
  readFileSync(join(root, "fixtures", "everywhere", "prompt-rewrite-golden-v1.json"), "utf8")
);

function run(args, input = "") {
  return spawnSync(process.execPath, [executable, ...args], { encoding: "utf8", input });
}

test("matches every deterministic rewrite golden case", () => {
  for (const testCase of golden.cases) {
    const first = run(["rewrite", "--action", testCase.action, "--stdin", "--json"], testCase.input);
    const second = run(["rewrite", "--action", testCase.action, "--stdin", "--json"], testCase.input);

    assert.equal(first.status, 0, testCase.name);
    assert.equal(first.stderr, "", testCase.name);
    assert.equal(first.stdout, second.stdout, testCase.name);
    const output = JSON.parse(first.stdout);
    assert.equal(output.schema_version, "prompt-transformation.1", testCase.name);
    assert.equal(output.tier, "rules", testCase.name);
    assert.equal(output.action, testCase.action, testCase.name);
    assert.equal(output.prompt, testCase.output, testCase.name);
  }
});

test("plain mode emits only the rewritten prompt and newline", () => {
  const result = run(["rewrite", "--action", "polish", "--stdin"], "hey, could you please fix this");
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "Please fix this\n");
  assert.equal(result.stderr, "");
  assert.doesNotMatch(result.stdout, /\u001b/);
});

test("rejects missing, duplicate, unknown, and argv prompt input", () => {
  for (const args of [
    ["rewrite"],
    ["rewrite", "--stdin"],
    ["rewrite", "--action", "enhance"],
    ["rewrite", "--action", "enhance", "--stdin", "--stdin"],
    ["rewrite", "--action", "enhance", "--stdin", "private prompt"],
    ["rewrite", "--action", "invent", "--stdin"],
  ]) {
    const result = run(args, "private stdin canary");
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "measurably_rewrite_error: invalid_arguments\n");
    assert.doesNotMatch(result.stderr, /canary|private/i);
  }
});

test("enforces bounded UTF-8 stdin with content-free errors", () => {
  const oversized = run(["rewrite", "--action", "polish", "--stdin"], "x".repeat(10_001));
  assert.equal(oversized.status, 3);
  assert.equal(oversized.stderr, "measurably_rewrite_error: payload_too_large\n");

  const invalidUtf8 = spawnSync(
    process.execPath,
    [executable, "rewrite", "--action", "polish", "--stdin"],
    { input: Buffer.from([0xc3, 0x28]) }
  );
  assert.equal(invalidUtf8.status, 2);
  assert.equal(invalidUtf8.stdout.byteLength, 0);
  assert.equal(invalidUtf8.stderr.toString("utf8"), "measurably_rewrite_error: invalid_input\n");

  const unsafeControl = run(["rewrite", "--action", "polish", "--stdin"], "safe\u001b[31munsafe");
  assert.equal(unsafeControl.status, 2);
  assert.equal(unsafeControl.stdout, "");
  assert.equal(unsafeControl.stderr, "measurably_rewrite_error: invalid_input\n");

  const crlf = run(["rewrite", "--action", "polish", "--stdin"], "first line\r\nsecond line\r\n");
  assert.equal(crlf.status, 0);
  assert.equal(crlf.stdout, "First line\nsecond line\n");

  const loneCarriageReturn = run(["rewrite", "--action", "polish", "--stdin"], "safe\rspoofed");
  assert.equal(loneCarriageReturn.status, 2);
  assert.equal(loneCarriageReturn.stdout, "");
  assert.equal(loneCarriageReturn.stderr, "measurably_rewrite_error: invalid_input\n");
});

test("generated rewrite runtime excludes network, persistence, environment, and logs", () => {
  const runtime = readFileSync(join(cliDirectory, "lib", "prompt-actions.js"), "utf8");
  for (const forbidden of [
    "fetch(", "XMLHttpRequest", "writeFile", "localStorage", "sessionStorage",
    "process.env", "Math.random", "Date.now", "console.", "navigator", "document",
    "window", "clipboard", "import(", "require(", "node:",
  ]) {
    assert.equal(runtime.includes(forbidden), false, forbidden);
  }
});

test("rewrite command does not eagerly load cloud or configuration modules", () => {
  const executableSource = readFileSync(executable, "utf8");
  const eagerImports = executableSource.slice(0, executableSource.indexOf("const BOLD"));
  assert.doesNotMatch(eagerImports, /lib\/(?:api|config)\.js/);
});

test("desktop editor has no clipboard read or automatic clipboard event path", () => {
  const desktop = readFileSync(join(root, "apps", "desktop", "src", "main.tsx"), "utf8");
  assert.doesNotMatch(desktop, /clipboard\.read|execCommand|onPaste|addEventListener\(["']paste/);
  assert.match(desktop, /onClick=\{\(\) => void copy\(\)\}/);
  assert.match(desktop, /navigator\.clipboard\.writeText\(prompt\)/);
});
