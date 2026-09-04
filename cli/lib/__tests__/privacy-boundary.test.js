import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const cliDirectory = join(testDirectory, "..", "..");
const executable = join(cliDirectory, "bin", "measurably.js");
const VALID_TOKEN = `msr_${"a".repeat(64)}`;

function run(args, input = "", options = {}) {
  return spawnSync(process.execPath, [executable, ...args], {
    encoding: "utf8",
    input,
    ...options,
  });
}

function privateHome() {
  const root = mkdtempSync(join(tmpdir(), "measurably-cli-privacy-"));
  return {
    root,
    env: { ...process.env, HOME: root, USERPROFILE: root },
    cleanup() { rmSync(root, { recursive: true, force: true }); },
  };
}

test("score, track, and login reject every prompt or token argv route", () => {
  const canary = "PRIVATE_ARGV_CANARY";
  for (const args of [
    ["score", canary],
    ["score", "--stdin", canary],
    ["track", "codex", canary],
    ["track", "codex", "--stdin", canary],
    ["login", "--token", canary],
    ["login", "--token-stdin", canary],
  ]) {
    const result = run(args, "PRIVATE_STDIN_CANARY");
    assert.equal(result.status, 2, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.match(result.stderr, /^measurably_(?:score|track|login)_error: invalid_arguments\n$/);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /PRIVATE_(?:ARGV|STDIN)_CANARY/);
  }
});

test("score and track enforce the shared UTF-8 byte cap with content-free errors", () => {
  for (const command of [
    ["score", "--stdin"],
    ["track", "codex", "--stdin"],
  ]) {
    const oversized = run(command, `SECRET_${"x".repeat(10_001)}`);
    assert.equal(oversized.status, 3);
    assert.equal(oversized.stdout, "");
    assert.match(oversized.stderr, /_error: payload_too_large\n$/);
    assert.doesNotMatch(oversized.stderr, /SECRET_/);

    const invalidUtf8 = spawnSync(process.execPath, [executable, ...command], {
      input: Buffer.from([0xc3, 0x28]),
    });
    assert.equal(invalidUtf8.status, 2);
    assert.equal(invalidUtf8.stdout.byteLength, 0);
    assert.match(invalidUtf8.stderr.toString("utf8"), /_error: invalid_input\n$/);

    const empty = run(command, " \n\t");
    assert.equal(empty.status, 2);
    assert.equal(empty.stdout, "");
    assert.match(empty.stderr, /_error: prompt_empty\n$/);
  }
});

test("login reads only a bounded, exact-format UTF-8 token from stdin", () => {
  const ctx = privateHome();
  try {
    const oversized = run(["login", "--token-stdin"], `msr_${"b".repeat(300)}`, { env: ctx.env });
    assert.equal(oversized.status, 3);
    assert.equal(oversized.stdout, "");
    assert.equal(oversized.stderr, "measurably_login_error: payload_too_large\n");
    assert.doesNotMatch(oversized.stderr, /bbbb/);

    const malformed = run(["login", "--token-stdin"], "SECRET_TOKEN_CANARY", { env: ctx.env });
    assert.equal(malformed.status, 2);
    assert.equal(malformed.stdout, "");
    assert.equal(malformed.stderr, "measurably_login_error: invalid_token\n");
    assert.doesNotMatch(malformed.stderr, /SECRET_TOKEN_CANARY/);

    const invalidUtf8 = spawnSync(
      process.execPath,
      [executable, "login", "--token-stdin"],
      { env: ctx.env, input: Buffer.from([0xc3, 0x28]) }
    );
    assert.equal(invalidUtf8.status, 2);
    assert.equal(invalidUtf8.stdout.byteLength, 0);
    assert.equal(invalidUtf8.stderr.toString("utf8"), "measurably_login_error: invalid_input\n");
  } finally {
    ctx.cleanup();
  }
});

test("token writes are atomic and private, and existing permissions are tightened", {
  skip: process.platform === "win32" ? "POSIX permission bits are not authoritative on Windows" : false,
}, () => {
  const ctx = privateHome();
  try {
    const configDirectory = join(ctx.root, ".measurably");
    const configFile = join(configDirectory, "config.json");
    mkdirSync(configDirectory, { mode: 0o777 });
    writeFileSync(configFile, '{"apiUrl":"https://example.invalid"}\n', { mode: 0o666 });
    chmodSync(configDirectory, 0o777);
    chmodSync(configFile, 0o666);

    const result = run(["login", "--token-stdin"], `${VALID_TOKEN}\n`, { env: ctx.env });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.equal(lstatSync(configDirectory).mode & 0o777, 0o700);
    assert.equal(lstatSync(configFile).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(configFile, "utf8")), {
      apiUrl: "https://example.invalid",
      token: VALID_TOKEN,
    });
    assert.deepEqual(readdirSync(configDirectory), ["config.json"]);
  } finally {
    ctx.cleanup();
  }
});

test("config persistence uses an exclusive private temp file and atomic rename", () => {
  const source = readFileSync(join(cliDirectory, "lib", "config.js"), "utf8");
  assert.match(source, /constants\.O_WRONLY \| constants\.O_CREAT \| constants\.O_EXCL/);
  assert.match(source, /renameSync\(temporaryFile, CONFIG_FILE\)/);
  assert.doesNotMatch(source, /writeFileSync\(CONFIG_FILE/);
});

test("symlinked config directories and files are refused without touching targets", {
  skip: process.platform === "win32" ? "symlink creation requires additional Windows privileges" : false,
}, () => {
  const directoryCtx = privateHome();
  try {
    const targetDirectory = join(directoryCtx.root, "target");
    mkdirSync(targetDirectory);
    symlinkSync(targetDirectory, join(directoryCtx.root, ".measurably"));
    const result = run(["login", "--token-stdin"], VALID_TOKEN, { env: directoryCtx.env });
    assert.equal(result.status, 2);
    assert.equal(result.stderr, "measurably_login_error: invalid_input\n");
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(VALID_TOKEN));
    assert.deepEqual(readdirSync(targetDirectory), []);
  } finally {
    directoryCtx.cleanup();
  }

  const fileCtx = privateHome();
  try {
    const configDirectory = join(fileCtx.root, ".measurably");
    const targetFile = join(fileCtx.root, "target.json");
    mkdirSync(configDirectory, { mode: 0o700 });
    writeFileSync(targetFile, "protected\n");
    symlinkSync(targetFile, join(configDirectory, "config.json"));
    const result = run(["login", "--token-stdin"], VALID_TOKEN, { env: fileCtx.env });
    assert.equal(result.status, 2);
    assert.equal(result.stderr, "measurably_login_error: invalid_input\n");
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(VALID_TOKEN));
    assert.equal(readFileSync(targetFile, "utf8"), "protected\n");
  } finally {
    fileCtx.cleanup();
  }

  const danglingCtx = privateHome();
  try {
    const configDirectory = join(danglingCtx.root, ".measurably");
    const missingTarget = join(danglingCtx.root, "missing-target.json");
    mkdirSync(configDirectory, { mode: 0o700 });
    symlinkSync(missingTarget, join(configDirectory, "config.json"));
    const result = run(["login", "--token-stdin"], VALID_TOKEN, { env: danglingCtx.env });
    assert.equal(result.status, 2);
    assert.equal(result.stderr, "measurably_login_error: invalid_input\n");
    assert.equal(result.stdout, "");
  } finally {
    danglingCtx.cleanup();
  }
});
