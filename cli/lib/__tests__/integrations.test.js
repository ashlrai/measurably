import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  IntegrationError,
  executeBoundedHostCommand,
  parseIntegrationCommand,
  resolveHostExecutable,
  resolveRuntimePaths,
  runIntegrationFlow,
} from "../integrations.js";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const cliPath = join(testDirectory, "..", "..", "bin", "measurably.js");
const runtime = Object.freeze({ node: "/absolute/runtime/node", cli: "/absolute/package/bin/measurably.js" });

function assertCode(callback, expected) {
  assert.throws(callback, (error) => error instanceof IntegrationError && error.code === expected);
}

test("parser defaults read-only actions to all hosts and requires explicit apply for one mutation", () => {
  assert.deepEqual(parseIntegrationCommand(["plan"]), {
    action: "plan", provider: "all", apply: false, json: false,
  });
  assert.deepEqual(parseIntegrationCommand(["status", "--provider", "codex", "--json"]), {
    action: "status", provider: "codex", apply: false, json: true,
  });
  assert.deepEqual(parseIntegrationCommand([
    "install", "--provider", "claude-code", "--apply", "--json",
  ]), { action: "install", provider: "claude-code", apply: true, json: true });
  assertCode(() => parseIntegrationCommand(["install", "--provider", "codex"]), "apply_required");
  assertCode(() => parseIntegrationCommand(["uninstall", "--provider", "all", "--apply"]), "apply_required");
  assertCode(() => parseIntegrationCommand(["status", "--apply"]), "invalid_arguments");
  assertCode(() => parseIntegrationCommand(["status", "--provider", "cursor"]), "invalid_arguments");
  assertCode(() => parseIntegrationCommand(["status", "--provider", "all", "--provider", "all"]), "invalid_arguments");
});

test("plan is deterministic, content-free, and does not resolve or execute a host", async () => {
  let calls = 0;
  const report = await runIntegrationFlow(parseIntegrationCommand(["plan"]), {
    runtime,
    findHost() { calls += 1; throw new Error("must not run"); },
    execute() { calls += 1; throw new Error("must not run"); },
  });
  assert.equal(calls, 0);
  assert.equal(report.schema_version, "integration-management.1");
  assert.deepEqual(report.results[0].commands.install, [
    "mcp", "add", "measurably", "--", runtime.node, runtime.cli, "mcp",
  ]);
  assert.deepEqual(report.results[1].commands.install, [
    "mcp", "add", "--transport", "stdio", "--scope", "user", "measurably",
    "--", runtime.node, runtime.cli, "mcp",
  ]);
  assert.equal(report.cmux.state, "indirect");
  assert.equal(report.cmux.direct_integration, false);
  assert.equal(report.privacy.prompt_content_read, false);
  assert.equal(report.privacy.child_output_returned, false);
  assert.equal(report.privacy.credentials_returned, false);
});

test("status uses bounded exact-name probes and returns only closed state", async () => {
  const calls = [];
  const report = await runIntegrationFlow(parseIntegrationCommand(["status"]), {
    runtime,
    findHost(command) { return `/absolute/hosts/${command}`; },
    async execute(request) {
      calls.push(request);
      return {
        completed: true,
        exitCode: request.executable.endsWith("codex") ? 0 : 1,
        notFound: request.executable.endsWith("claude"),
      };
    },
  });
  assert.deepEqual(report.results, [
    { provider: "codex", state: "configured" },
    { provider: "claude-code", state: "not_configured" },
  ]);
  assert.deepEqual(calls.map(({ executable, args, timeoutMs, maxOutputBytes }) => ({
    executable, args, timeoutMs, maxOutputBytes,
  })), [
    { executable: "/absolute/hosts/codex", args: ["mcp", "get", "measurably"], timeoutMs: 10_000, maxOutputBytes: 65_536 },
    { executable: "/absolute/hosts/claude", args: ["mcp", "get", "measurably"], timeoutMs: 10_000, maxOutputBytes: 65_536 },
  ]);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_CHILD_OUTPUT_CANARY/u);
});

test("install and uninstall use exact commands, verify state, and avoid overwrite", async () => {
  const installCalls = [];
  const installExits = [
    { exitCode: 1, notFound: true },
    { exitCode: 0, notFound: false },
    { exitCode: 0, notFound: false },
  ];
  const installed = await runIntegrationFlow(parseIntegrationCommand([
    "install", "--provider", "claude-code", "--apply",
  ]), {
    runtime,
    findHost: () => "/absolute/hosts/claude",
    async execute(request) {
      installCalls.push(request);
      return { completed: true, ...installExits.shift() };
    },
  });
  assert.deepEqual(installed.results, [{ provider: "claude-code", state: "configured", changed: true }]);
  assert.deepEqual(installCalls.map((call) => call.args), [
    ["mcp", "get", "measurably"],
    ["mcp", "add", "--transport", "stdio", "--scope", "user", "measurably", "--", runtime.node, runtime.cli, "mcp"],
    ["mcp", "get", "measurably"],
  ]);
  assert.equal(installCalls[1].timeoutMs, 30_000);

  let overwriteCalls = 0;
  const unchanged = await runIntegrationFlow(parseIntegrationCommand([
    "install", "--provider", "codex", "--apply",
  ]), {
    runtime,
    findHost: () => "/absolute/hosts/codex",
    async execute() { overwriteCalls += 1; return { completed: true, exitCode: 0 }; },
  });
  assert.equal(overwriteCalls, 1);
  assert.deepEqual(unchanged.results, [{ provider: "codex", state: "already_configured", changed: false }]);

  const uninstallCalls = [];
  const uninstallExits = [
    { exitCode: 0, notFound: false },
    { exitCode: 0, notFound: false },
    { exitCode: 1, notFound: true },
  ];
  const removed = await runIntegrationFlow(parseIntegrationCommand([
    "uninstall", "--provider", "codex", "--apply",
  ]), {
    runtime,
    findHost: () => "/absolute/hosts/codex",
    async execute(request) {
      uninstallCalls.push(request);
      return { completed: true, ...uninstallExits.shift() };
    },
  });
  assert.deepEqual(removed.results, [{ provider: "codex", state: "removed", changed: true }]);
  assert.deepEqual(uninstallCalls.map((call) => call.args), [
    ["mcp", "get", "measurably"],
    ["mcp", "remove", "measurably"],
    ["mcp", "get", "measurably"],
  ]);
});

test("unexpected child failures close to a stable code without reflecting details", async () => {
  const report = await runIntegrationFlow(parseIntegrationCommand([
    "status", "--provider", "codex",
  ]), {
    runtime,
    findHost: () => "/absolute/hosts/codex",
    async execute() { throw new Error("PRIVATE_CHILD_OUTPUT_CANARY"); },
  });
  assert.deepEqual(report.results, [{ provider: "codex", state: "error", error_code: "host_failed" }]);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_CHILD_OUTPUT_CANARY/u);
});

test("an unexplained nonzero status is an error and never authorizes an install", async () => {
  let calls = 0;
  const report = await runIntegrationFlow(parseIntegrationCommand([
    "install", "--provider", "codex", "--apply",
  ]), {
    runtime,
    findHost: () => "/absolute/hosts/codex",
    async execute() {
      calls += 1;
      return { completed: true, exitCode: 7, notFound: false };
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(report.results, [{ provider: "codex", state: "error", error_code: "status_failed" }]);
});

test("CLI rejects mutations without apply and never reflects unknown arguments", () => {
  const missingApply = spawnSync(process.execPath, [
    cliPath, "integrations", "install", "--provider", "codex",
  ], { encoding: "utf8" });
  assert.equal(missingApply.status, 2);
  assert.equal(missingApply.stdout, "");
  assert.equal(missingApply.stderr, "measurably_integrations_error: apply_required\n");

  const unknown = spawnSync(process.execPath, [
    cliPath, "integrations", "status", "PRIVATE_ARGV_CANARY",
  ], { encoding: "utf8" });
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, "");
  assert.equal(unknown.stderr, "measurably_integrations_error: invalid_arguments\n");
  assert.doesNotMatch(unknown.stderr, /PRIVATE_ARGV_CANARY/u);
});

test("subprocess implementation is bounded and explicitly shell-free", () => {
  const source = readFileSync(join(testDirectory, "..", "integrations.js"), "utf8");
  assert.match(source, /execFile\(/u);
  assert.match(source, /maxBuffer: maxOutputBytes/u);
  assert.match(source, /timeout: timeoutMs/u);
  assert.match(source, /shell: false/u);
  assert.doesNotMatch(source, /\bexec\s*\(|spawnSync|execSync/u);
});

test("host discovery is absolute and cross-platform without accepting Windows shell shims", () => {
  const root = mkdtempSync(join(tmpdir(), "measurably-host-resolution-"));
  try {
    const posixDirectory = join(root, "posix");
    const windowsDirectory = join(root, "windows");
    mkdirSync(posixDirectory);
    mkdirSync(windowsDirectory);
    const codex = join(posixDirectory, "codex");
    const claudeExe = join(windowsDirectory, "claude.exe");
    const claudeCmd = join(windowsDirectory, "claude.cmd");
    writeFileSync(codex, "#!/bin/sh\nexit 0\n");
    writeFileSync(claudeExe, "native-placeholder");
    writeFileSync(claudeCmd, "@echo off\n");
    chmodSync(codex, 0o755);

    assert.equal(resolveHostExecutable("codex", {
      platform: "linux", pathValue: posixDirectory,
    }), realpathSync.native(codex));
    assert.equal(resolveHostExecutable("claude", {
      platform: "win32", pathValue: windowsDirectory, pathExt: ".CMD;.EXE",
    }), realpathSync.native(claudeExe));

    rmSync(claudeExe);
    assertCode(() => resolveHostExecutable("claude", {
      platform: "win32", pathValue: windowsDirectory, pathExt: ".CMD",
    }), "host_unavailable");
    assert.ok(isAbsolute(resolveRuntimePaths().node));
    assert.ok(resolveRuntimePaths().cli.endsWith(join("cli", "bin", "measurably.js")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("real child processes are terminated on timeout and capped on output", async () => {
  await assert.rejects(executeBoundedHostCommand({
    executable: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    timeoutMs: 50,
    maxOutputBytes: 1_024,
  }), (error) => error instanceof IntegrationError && error.code === "host_timeout");

  await assert.rejects(executeBoundedHostCommand({
    executable: process.execPath,
    args: ["-e", "process.stdout.write('x'.repeat(4096))"],
    timeoutMs: 1_000,
    maxOutputBytes: 128,
  }), (error) => error instanceof IntegrationError && error.code === "host_output_limit");
});
