import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  MAX_NEXT_ASSISTANT_TURN_BYTES,
  MAX_NEXT_USER_TURN_BYTES,
  parseNextPromptContext,
} from "../prompt-intelligence.js";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const cliDirectory = join(testDirectory, "..", "..");
const root = join(cliDirectory, "..");
const executable = join(cliDirectory, "bin", "measurably.js");
const golden = JSON.parse(
  readFileSync(join(root, "fixtures", "everywhere", "next-prompt-golden-v1.json"), "utf8")
);

function run(args, input = "") {
  return spawnSync(process.execPath, [executable, ...args], {
    encoding: "utf8",
    input,
  });
}

test("matches every deterministic golden case", () => {
  for (const testCase of golden.cases) {
    const first = run(["next", "--stdin", "--json"], JSON.stringify(testCase.context));
    const second = run(["next", "--stdin", "--json"], JSON.stringify(testCase.context));

    assert.equal(first.status, 0, testCase.name);
    assert.equal(first.stderr, "", testCase.name);
    assert.equal(first.stdout, second.stdout, testCase.name);
    assert.equal(JSON.parse(first.stdout).reason_id, testCase.reason_id, testCase.name);
  }
});

test("plain mode emits exactly one suggested prompt and newline", () => {
  const result = run(
    ["next", "--stdin"],
    JSON.stringify({
      schema_version: "next-context.1",
      turns: [
        { role: "user", content: "Build the API." },
        { role: "assistant", content: "I implemented the API." },
      ],
    })
  );

  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    "Verify the implementation above against my original requirements. Report the available evidence, call out any remaining gaps, and propose the next safe check.\n"
  );
  assert.doesNotMatch(result.stdout, /\u001b/);
  assert.equal(result.stderr, "");
});

test("rejects arguments, malformed envelopes, and prompt text in argv", () => {
  const context = JSON.stringify({
    schema_version: "next-context.1",
    turns: [
      { role: "user", content: "Request." },
      { role: "assistant", content: "Response." },
    ],
  });

  for (const args of [
    ["next"],
    ["next", "--json"],
    ["next", "--stdin", "--stdin"],
    ["next", "--stdin", "--json", "--json"],
    ["next", "--stdin", "private prompt text"],
  ]) {
    const result = run(args, context);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "measurably_next_error: invalid_arguments\n");
  }

  const malformed = run(["next", "--stdin"], "not-json SECRET_CANARY");
  assert.equal(malformed.status, 2);
  assert.equal(malformed.stdout, "");
  assert.equal(malformed.stderr, "measurably_next_error: invalid_input\n");
  assert.doesNotMatch(malformed.stderr, /SECRET_CANARY/);
});

test("enforces byte limits and invalid UTF-8 without echoing content", () => {
  const oversized = run(["next", "--stdin"], "x".repeat(65_537));
  assert.equal(oversized.status, 3);
  assert.equal(oversized.stderr, "measurably_next_error: payload_too_large\n");

  const invalidUtf8 = spawnSync(process.execPath, [executable, "next", "--stdin"], {
    input: Buffer.from([0xc3, 0x28]),
  });
  assert.equal(invalidUtf8.status, 2);
  assert.equal(invalidUtf8.stdout.byteLength, 0);
  assert.equal(invalidUtf8.stderr.toString("utf8"), "measurably_next_error: invalid_input\n");
});

test("validates exact turn byte boundaries and rejects unknown fields", () => {
  assert.doesNotThrow(() =>
    parseNextPromptContext({
      schema_version: "next-context.1",
      turns: [
        { role: "user", content: "u".repeat(MAX_NEXT_USER_TURN_BYTES) },
        { role: "assistant", content: "a".repeat(MAX_NEXT_ASSISTANT_TURN_BYTES) },
      ],
    })
  );
  assert.throws(
    () =>
      parseNextPromptContext({
        schema_version: "next-context.1",
        turns: [
          { role: "user", content: "u".repeat(MAX_NEXT_USER_TURN_BYTES + 1) },
          { role: "assistant", content: "Response." },
        ],
      }),
    /payload_too_large/
  );
  assert.throws(
    () =>
      parseNextPromptContext({
        schema_version: "next-context.1",
        turns: [
          { role: "user", content: "Request.", metadata: "not allowed" },
          { role: "assistant", content: "Response." },
        ],
      }),
    /invalid_input/
  );
});

test("runtime has no network, persistence, environment, or randomness hooks", () => {
  const runtime = readFileSync(join(cliDirectory, "lib", "prompt-intelligence.js"), "utf8");
  for (const forbidden of [
    "fetch(",
    "XMLHttpRequest",
    "writeFile",
    "localStorage",
    "sessionStorage",
    "process.env",
    "Math.random",
    "Date.now",
  ]) {
    assert.equal(runtime.includes(forbidden), false, forbidden);
  }
});

test("next command does not eagerly load cloud or configuration modules", () => {
  const executableSource = readFileSync(executable, "utf8");
  const eagerImports = executableSource.slice(0, executableSource.indexOf("const BOLD"));
  assert.doesNotMatch(eagerImports, /lib\/(?:api|config)\.js/);
});

test("generated scorer remains executable and numerically shaped", () => {
  const result = run(["score", "--stdin"], "Build a TypeScript API with JSON output");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /AES Score:/);
  assert.doesNotMatch(result.stdout, /NaN/);
});
