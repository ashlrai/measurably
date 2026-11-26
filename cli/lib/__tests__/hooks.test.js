import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import {
  HOOK_OWNER,
  buildHookHandler,
  hookManifestPath,
  hookSettingsPath,
  hookStatus,
  installHook,
  uninstallHook,
} from "../hook-config.js";
import { adaptOfficialHookInput, sendToClient } from "../hook-bridge.js";

const here = dirname(fileURLToPath(import.meta.url));
const bridgePath = join(here, "..", "hook-bridge.js");
const cliPath = join(here, "..", "..", "bin", "measurably.js");
const supportedProvider = process.platform === "win32" ? "claude" : "codex";
const shebangFixtureSkip = process.platform === "win32" && "Fixture uses a POSIX executable script";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "measurably-hooks-"));
  const clientPath = join(root, "measurably-test-hook-client");
  writeFileSync(clientPath, "fixture", { mode: 0o700 });
  return {
    root,
    clientPath,
    cleanup() { rmSync(root, { recursive: true, force: true }); },
  };
}

function seedSettings(ctx, provider, value, spacing = 4) {
  const filePath = hookSettingsPath(provider, ctx.root);
  mkdirSync(dirname(filePath), { recursive: true });
  const raw = `${JSON.stringify(value, null, spacing)}\n`;
  writeFileSync(filePath, raw, { mode: 0o640 });
  return { filePath, raw };
}

test("install is additive, cmux-aware, byte-backed, manifested, and idempotent", () => {
  const value = {
    theme: "dark",
    hooks: {
      UserPromptSubmit: [{
        hooks: [{ type: "command", command: "/Applications/cmux.app/Contents/Resources/bin/cmux hooks feed --source codex", timeout: 2 }],
      }],
      Stop: [{ hooks: [{ type: "command", command: "/opt/acme/stop" }] }],
    },
  };
  const ctx = fixture();
  try {
    const seeded = seedSettings(ctx, supportedProvider, value);
    const result = installHook({
      provider: supportedProvider, homeDirectory: ctx.root, clientPath: ctx.clientPath,
      bridgePath, now: () => 1_700_000_000_000,
    });
    assert.equal(result.changed, true);
    assert.equal(result.cmuxDetected, true);
    assert.deepEqual(readFileSync(result.backupPath), Buffer.from(seeded.raw));
    if (process.platform !== "win32") {
      assert.equal(lstatSync(seeded.filePath).mode & 0o777, 0o640);
      assert.equal(lstatSync(result.backupPath).mode & 0o777, 0o600);
    }

    const updated = JSON.parse(readFileSync(seeded.filePath, "utf8"));
    assert.equal(updated.theme, "dark");
    assert.deepEqual(updated.hooks.Stop, value.hooks.Stop);
    assert.deepEqual(updated.hooks.UserPromptSubmit[0], value.hooks.UserPromptSubmit[0]);
    const handler = updated.hooks.UserPromptSubmit[1].hooks[0];
    const command = [handler.command, ...(handler.args ?? [])].join(" ");
    assert.match(command, new RegExp(`--managed-by=${HOOK_OWNER}`));
    assert.ok(command.includes(`--provider=${supportedProvider}`));

    const manifestPath = hookManifestPath(ctx.root);
    if (process.platform !== "win32") {
      assert.equal(lstatSync(manifestPath).mode & 0o777, 0o600);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.installations[supportedProvider].settings_path, seeded.filePath);
    assert.doesNotMatch(readFileSync(manifestPath, "utf8"), /Summarize|Repeatable|never expose/);

    const second = installHook({
      provider: supportedProvider, homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
    });
    assert.equal(second.changed, false);
    assert.equal(second.backupPath, null);
    const status = hookStatus({ provider: supportedProvider, homeDirectory: ctx.root });
    assert.equal(status.state, supportedProvider === "codex" ? "trust-required" : "configured");
    assert.equal(status.configured, true);
    assert.equal(status.filesValid, true);
    assert.equal(status.healthy, false);
    assert.equal(status.agentHealth, "not-checked");
  } finally { ctx.cleanup(); }
});

test("default hook mutations fail before changing any file on Windows", () => {
  const ctx = fixture();
  try {
    const installed = installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
    });
    const settingsBefore = readFileSync(installed.filePath);
    const manifestPath = hookManifestPath(ctx.root);
    const manifestBefore = readFileSync(manifestPath);
    const settingsDirectoryBefore = readdirSync(dirname(installed.filePath)).sort();
    const manifestDirectoryBefore = readdirSync(dirname(manifestPath)).sort();

    for (const action of ["install", "uninstall"]) {
      const script = `
        Object.defineProperty(process, "platform", { value: "win32" });
        process.argv = [process.execPath, ${JSON.stringify(cliPath)}, "hooks", ${JSON.stringify(action)}];
        await import(${JSON.stringify(`${pathToFileURL(cliPath).href}?windows-hooks-${action}`)});
      `;
      const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {
        cwd: ctx.root,
        encoding: "utf8",
        env: { ...process.env, HOME: ctx.root, USERPROFILE: ctx.root },
      });
      assert.equal(result.status, 3, result.stderr);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "measurably_hooks_error: unsupported_platform\n");
      assert.deepEqual(readFileSync(installed.filePath), settingsBefore);
      assert.deepEqual(readFileSync(manifestPath), manifestBefore);
      assert.deepEqual(readdirSync(dirname(installed.filePath)).sort(), settingsDirectoryBefore);
      assert.deepEqual(readdirSync(dirname(manifestPath)).sort(), manifestDirectoryBefore);
    }
  } finally { ctx.cleanup(); }
});

test("uninstall requires manifest and removes only the byte-identical handler", () => {
  const ctx = fixture();
  try {
    const installed = installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
    });
    const settings = JSON.parse(readFileSync(installed.filePath, "utf8"));
    settings.hooks.UserPromptSubmit.unshift({ hooks: [
      { type: "command", command: "/opt/measurably-custom-hook", timeout: 9 },
      { type: "command", command: "cmux hooks claude-hook", timeout: 2 },
    ] });
    writeFileSync(installed.filePath, `${JSON.stringify(settings, null, 2)}\n`);
    const before = readFileSync(installed.filePath);
    const result = uninstallHook({ provider: "claude", homeDirectory: ctx.root, now: () => 42 });
    assert.equal(result.removed, 1);
    assert.deepEqual(readFileSync(result.backupPath), before);
    const updated = JSON.parse(readFileSync(installed.filePath, "utf8"));
    assert.deepEqual(updated.hooks.UserPromptSubmit, [settings.hooks.UserPromptSubmit[0]]);
    assert.equal(result.cmuxDetected, true);
    assert.equal(JSON.parse(readFileSync(hookManifestPath(ctx.root), "utf8")).installations.claude, undefined);
  } finally { ctx.cleanup(); }
});

test("uninstall refuses an owner-marked handler modified after installation", () => {
  const ctx = fixture();
  try {
    const installed = installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
    });
    const settings = JSON.parse(readFileSync(installed.filePath, "utf8"));
    settings.hooks.UserPromptSubmit[0].hooks[0].timeout = 99;
    const tampered = `${JSON.stringify(settings, null, 2)}\n`;
    writeFileSync(installed.filePath, tampered);
    assert.throws(() => uninstallHook({ provider: "claude", homeDirectory: ctx.root }), /stale_installation/);
    assert.equal(readFileSync(installed.filePath, "utf8"), tampered);
    assert.equal(hookStatus({ provider: "claude", homeDirectory: ctx.root }).state, "stale");
  } finally { ctx.cleanup(); }
});

test("invalid existing JSON fails closed without rewriting it", () => {
  const ctx = fixture();
  try {
    const filePath = hookSettingsPath(supportedProvider, ctx.root);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, "{not json\n");
    assert.throws(() => installHook({
      provider: supportedProvider, homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
    }), /invalid_json/);
    assert.equal(readFileSync(filePath, "utf8"), "{not json\n");
    assert.equal(hookStatus({ provider: supportedProvider, homeDirectory: ctx.root }).state, "invalid-config");
  } finally { ctx.cleanup(); }
});

test("Claude Windows uses shell-independent exec form for PowerShell and Git Bash", () => {
  const options = {
    provider: "claude",
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    bridgePath: "C:\\Users\\Case O'Brien\\Measurably\\hook-bridge.js",
    clientPath: "C:\\Program Files\\Measurably\\measurably-claude-hook-client.exe",
    platform: "win32",
  };
  assert.deepEqual(buildHookHandler(options), {
    type: "command",
    command: options.nodePath,
    args: [
      options.bridgePath,
      "--provider=claude",
      `--client=${options.clientPath}`,
      `--managed-by=${HOOK_OWNER}`,
    ],
    timeout: 2,
  });
});

test("Codex Windows refuses both PowerShell and Git Bash shell serialization", () => {
  const options = {
    provider: "codex",
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    bridgePath: "C:\\Users\\Case O'Brien\\Measurably\\hook-bridge.js",
    clientPath: "C:\\Program Files\\Measurably\\measurably-codex-hook-client.exe",
    platform: "win32",
  };
  assert.throws(() => buildHookHandler({ ...options, windowsShell: "powershell" }), /windows_codex_hook_unsupported/);
  assert.throws(() => buildHookHandler({ ...options, windowsShell: "git-bash" }), /windows_codex_hook_unsupported/);
});

test("concurrent external writer wins and install aborts before rename", () => {
  const ctx = fixture();
  try {
    const seeded = seedSettings(ctx, supportedProvider, { hooks: {} });
    const external = '{"external":true}\n';
    assert.throws(() => installHook({
      provider: supportedProvider, homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
      _beforeConfigCommit: () => writeFileSync(seeded.filePath, external),
    }), /concurrent_config_change/);
    assert.equal(readFileSync(seeded.filePath, "utf8"), external);
    assert.equal(existsSync(hookManifestPath(ctx.root)), false);
  } finally { ctx.cleanup(); }
});

test("install rolls back settings when the manifest commit fails", () => {
  const ctx = fixture();
  try {
    const seeded = seedSettings(ctx, "claude", {
      theme: "dark",
      hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "cmux hooks claude-hook" }] }] },
    });
    assert.throws(() => installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
      _beforeManifestCommit: () => { throw new Error("simulated_manifest_failure"); },
    }), /simulated_manifest_failure/);
    assert.deepEqual(readFileSync(seeded.filePath), Buffer.from(seeded.raw));
    assert.equal(existsSync(hookManifestPath(ctx.root)), false);
  } finally { ctx.cleanup(); }
});

test("install rollback does not overwrite a concurrent post-commit settings change", () => {
  const ctx = fixture();
  try {
    const seeded = seedSettings(ctx, "claude", { hooks: {} });
    const external = '{"external":"post-commit"}\n';
    assert.throws(() => installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
      _beforeManifestCommit: () => {
        writeFileSync(seeded.filePath, external);
        throw new Error("simulated_manifest_failure");
      },
    }), /transaction_rollback_conflict/);
    assert.equal(readFileSync(seeded.filePath, "utf8"), external);
    assert.equal(existsSync(hookManifestPath(ctx.root)), false);
  } finally { ctx.cleanup(); }
});

test("uninstall rolls back settings and manifest when the manifest commit fails", () => {
  const ctx = fixture();
  try {
    const installed = installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
    });
    const manifestPath = hookManifestPath(ctx.root);
    const settingsBefore = readFileSync(installed.filePath);
    const manifestBefore = readFileSync(manifestPath);
    assert.throws(() => uninstallHook({
      provider: "claude", homeDirectory: ctx.root,
      _beforeManifestCommit: () => { throw new Error("simulated_manifest_failure"); },
    }), /simulated_manifest_failure/);
    assert.deepEqual(readFileSync(installed.filePath), settingsBefore);
    assert.deepEqual(readFileSync(manifestPath), manifestBefore);
    assert.equal(hookStatus({ provider: "claude", homeDirectory: ctx.root }).state, "configured");
  } finally { ctx.cleanup(); }
});

test("symlink swap before commit is refused without touching its target", () => {
  const ctx = fixture();
  try {
    const seeded = seedSettings(ctx, "claude", { hooks: {} });
    const target = join(ctx.root, "protected.json");
    writeFileSync(target, "protected\n");
    assert.throws(() => installHook({
      provider: "claude", homeDirectory: ctx.root, clientPath: ctx.clientPath, bridgePath,
      _beforeConfigCommit: () => {
        unlinkSync(seeded.filePath);
        symlinkSync(target, seeded.filePath);
      },
    }), /config_symlink_refused/);
    assert.equal(readFileSync(target, "utf8"), "protected\n");
    assert.equal(lstatSync(seeded.filePath).isSymbolicLink(), true);
  } finally { ctx.cleanup(); }
});

test("Codex requires its official turn reference and prompt content is never fingerprinted", () => {
  const codex = adaptOfficialHookInput("codex", {
    hook_event_name: "UserPromptSubmit", session_id: "session-1", turn_id: "turn-2",
    prompt: "Summarize the acceptance evidence.",
  }, () => 1234);
  assert.equal(codex.invocation_ref, "turn-2");
  assert.throws(() => adaptOfficialHookInput("codex", {
    hook_event_name: "UserPromptSubmit", session_id: "session-1", prompt: "never hash this",
  }), /provider_reference_unavailable/);
});

test("official Claude UserPromptSubmit fixture gets a random non-content invocation reference", () => {
  const documentedFixture = {
    session_id: "abc123",
    transcript_path: "/Users/example/.claude/projects/example/abc123.jsonl",
    cwd: "/Users/example/project",
    permission_mode: "default",
    hook_event_name: "UserPromptSubmit",
    prompt: "Write a function to calculate factorial",
  };
  const generatedReference = "018f5c38-2c13-7d42-b67c-84f20da9c047";
  const claude = adaptOfficialHookInput("claude", documentedFixture, () => 1234, () => generatedReference);
  assert.deepEqual(claude, {
    protocol_version: "hook-client.1",
    invocation_ref: generatedReference,
    session_id: "abc123",
    occurred_at_ms: 1234,
    prompt: documentedFixture.prompt,
  });
  assert.notEqual(claude.invocation_ref, documentedFixture.prompt);
  assert.notEqual(claude.invocation_ref, documentedFixture.session_id);
  assert.notEqual(claude.invocation_ref, documentedFixture.transcript_path);

  const claudeWithProviderReference = adaptOfficialHookInput("claude", {
    hook_event_name: "UserPromptSubmit", session_id: "session-1", prompt_id: "prompt-9",
    prompt: "never hash this",
  });
  assert.equal(claudeWithProviderReference.invocation_ref, "prompt-9");
});

test("native client receives prompt only on stdin and retains Linux DBUS session", { skip: shebangFixtureSkip }, async () => {
  const ctx = fixture();
  try {
    const outputPath = join(ctx.root, "received.json");
    const executablePath = join(ctx.root, "receiver");
    const script = `#!${process.execPath}\nimport { writeFileSync } from "node:fs";\nlet input = "";\nprocess.stdin.setEncoding("utf8");\nfor await (const chunk of process.stdin) input += chunk;\nwriteFileSync(${JSON.stringify(outputPath)}, JSON.stringify({ argv: process.argv.slice(2), input, dbus: process.env.DBUS_SESSION_BUS_ADDRESS, secret: process.env.UNRELATED_SECRET }));\n`;
    writeFileSync(executablePath, script, { mode: 0o700 });
    chmodSync(executablePath, 0o700);
    const envelope = { protocol_version: "hook-client.1", invocation_ref: "turn-1",
      session_id: "session-1", occurred_at_ms: 1, prompt: "never expose this prompt" };
    await sendToClient(executablePath, envelope, {
      PATH: process.env.PATH,
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
      UNRELATED_SECRET: "do-not-forward",
    });
    const received = JSON.parse(readFileSync(outputPath, "utf8"));
    assert.deepEqual(received.argv, []);
    assert.deepEqual(JSON.parse(received.input), envelope);
    assert.equal(received.dbus, "unix:path=/run/user/1000/bus");
    assert.equal(received.secret, undefined);
  } finally { ctx.cleanup(); }
});

test("child deadline is below provider timeout and terminates a hung client", { skip: shebangFixtureSkip }, async () => {
  const ctx = fixture();
  try {
    const executablePath = join(ctx.root, "hung-client");
    writeFileSync(executablePath, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`, { mode: 0o700 });
    chmodSync(executablePath, 0o700);
    const started = Date.now();
    await assert.rejects(sendToClient(executablePath, { prompt: "transient" }), /client_timeout/);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 1_300 && elapsed < 2_000, `deadline elapsed ${elapsed}ms`);
  } finally { ctx.cleanup(); }
});
