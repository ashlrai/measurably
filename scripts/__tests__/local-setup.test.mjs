import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { rmSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  createPlan,
  install,
  launchdPlist,
  parseArguments,
  pathsFor,
  status,
  systemdUnit,
  uninstall,
} from "../local-setup/local-setup.mjs";

const roots = [];
const projectRoot = resolve(import.meta.dirname, "..", "..");
const realBridge = join(projectRoot, "cli", "lib", "hook-bridge.js");
const realManager = join(projectRoot, "cli", "lib", "hook-config.js");

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "measurably-local-setup-"));
  roots.push(root);
  const home = join(root, "home");
  const sources = join(root, "sources");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(sources, { recursive: true, mode: 0o700 });
  const binary = (name) => {
    const file = join(sources, name);
    writeFileSync(file, "built-artifact", { mode: 0o700 });
    chmodSync(file, 0o700);
    return file;
  };
  return {
    root,
    home,
    options: {
      agent: binary("measurably-agent"),
      nextClient: binary("measurably-next"),
      codexClient: binary("measurably-codex-hook-client"),
      claudeClient: binary("measurably-claude-hook-client"),
      hookBridge: realBridge,
      hookManager: realManager,
    },
  };
}

function fakeManager() {
  const calls = [];
  return {
    calls,
    hookSettingsPath(provider, homeDirectory) {
      return provider === "codex"
        ? join(homeDirectory, ".codex", "hooks.json")
        : join(homeDirectory, ".claude", "settings.json");
    },
    hookManifestPath(homeDirectory) {
      return join(homeDirectory, ".measurably", "hook-installations.json");
    },
    installHook(input) {
      calls.push(["install", input]);
      return { provider: input.provider, changed: true };
    },
    uninstallHook(input) {
      calls.push(["uninstall", input]);
      return { provider: input.provider, changed: true, removed: 1 };
    },
    hookStatus(input) {
      calls.push(["status", input]);
      return {
        provider: input.provider,
        state: "configured",
        configured: true,
        filesValid: true,
      };
    },
  };
}

function fakeRunner(failWhen = () => false) {
  const calls = [];
  let active = true;
  const runner = (command, args) => {
    calls.push([command, args]);
    if (failWhen(command, args, calls.length)) return { status: 1, stderr: "simulated failure" };
    const operation = args.join(" ");
    if ((command === "systemctl" && operation === "--user is-active measurably-agent.service")
      || (command === "launchctl" && args[0] === "print")) {
      return active
        ? { status: 0, stderr: "" }
        : { status: command === "systemctl" ? 3 : 3, stderr: "Could not find service" };
    }
    if ((command === "systemctl" && operation === "--user stop measurably-agent.service")
      || (command === "launchctl" && args[0] === "bootout")) active = false;
    if ((command === "systemctl" && operation === "--user enable --now measurably-agent.service")
      || (command === "launchctl" && new Set(["bootstrap", "kickstart"]).has(args[0]))) active = true;
    return { status: 0, stderr: "" };
  };
  runner.calls = calls;
  return runner;
}

test("default invocation is a non-mutating plan and install needs --apply", () => {
  const ctx = fixture();
  const parsed = parseArguments([
    "--agent", ctx.options.agent,
    "--next-client", ctx.options.nextClient,
    "--codex-client", ctx.options.codexClient,
    "--claude-client", ctx.options.claudeClient,
    "--hook-bridge", ctx.options.hookBridge,
    "--hook-manager", ctx.options.hookManager,
  ]);
  assert.equal(parsed.action, "plan");
  assert.equal(parsed.apply, false);
  const plan = createPlan(parsed, { platform: "linux", homeDirectory: ctx.home, env: {} });
  assert.equal(plan.mode, "plan");
  assert.equal(existsSync(plan.paths.installRoot), false);
  assert.throws(() => parseArguments(["install"]), /install_requires_apply/u);
});

test("all source artifact paths must be explicit and absolute", () => {
  const ctx = fixture();
  assert.throws(
    () => createPlan({ ...ctx.options, agent: "./measurably-agent" }, { platform: "linux", homeDirectory: ctx.home }),
    /agent_absolute_path_required/u,
  );
  assert.throws(
    () => pathsFor({ platform: "linux", homeDirectory: ctx.home, env: { XDG_DATA_HOME: "relative" } }),
    /xdg_absolute_paths_required/u,
  );
});

test("linux apply copies private files, provisions opaque credentials, installs hooks, and starts user service", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const result = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager, nodePath: process.execPath },
  );

  assert.equal(result.mode, "applied");
  assert.equal(statSync(result.files.agent).mode & 0o777, 0o700);
  assert.equal(statSync(result.files.hookBridge).mode & 0o777, 0o600);
  assert.equal(statSync(result.paths.dataDirectory).mode & 0o777, 0o700);
  assert.equal(statSync(result.paths.servicePath).mode & 0o777, 0o600);
  assert.match(readFileSync(result.paths.servicePath, "utf8"), /NoNewPrivileges=true/u);
  const manifest = JSON.parse(readFileSync(result.files.manifest, "utf8"));
  assert.equal(manifest.runtime_artifacts.length, 6);
  assert.equal(manifest.runtime_artifacts.every(({ sha256 }) => /^[a-f0-9]{64}$/u.test(sha256)), true);
  assert.match(manifest.service_sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(runner.calls.filter(([command]) => command === result.files.agent).map(([, args]) => args), [
    ["credentials", "provision", "--apply"],
    ["credentials", "enable", "cli", "--apply"],
    ["credentials", "enable", "codex-hook", "--apply"],
    ["credentials", "enable", "claude-hook", "--apply"],
  ]);
  assert.deepEqual(manager.calls.filter(([action]) => action === "install").map(([action, input]) => [action, input.provider]), [
    ["install", "codex"],
    ["install", "claude"],
  ]);
  assert.deepEqual(runner.calls.slice(-4), [
    ["systemctl", ["--user", "daemon-reload"]],
    ["systemctl", ["--user", "enable", "--now", "measurably-agent.service"]],
    ["systemctl", ["--user", "is-active", "measurably-agent.service"]],
    [result.files.nextClient, ["agent-health"]],
  ]);
});

test("real hook manager preserves unrelated cmux hooks and makes byte-exact backups", async () => {
  const ctx = fixture();
  const codexDirectory = join(ctx.home, ".codex");
  const claudeDirectory = join(ctx.home, ".claude");
  mkdirSync(codexDirectory, { recursive: true });
  mkdirSync(claudeDirectory, { recursive: true });
  const codexBytes = Buffer.from('{"custom":{"spacing":true},"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"cmux hooks feed --source codex","timeout":2}]}]}}\n');
  const claudeBytes = Buffer.from('{\n  "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "/opt/acme/stop"}]}]}\n}\n');
  writeFileSync(join(codexDirectory, "hooks.json"), codexBytes, { mode: 0o640 });
  writeFileSync(join(claudeDirectory, "settings.json"), claudeBytes, { mode: 0o600 });

  const result = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner: fakeRunner(), nodePath: process.execPath },
  );
  const updatedCodex = JSON.parse(readFileSync(join(codexDirectory, "hooks.json"), "utf8"));
  const updatedClaude = JSON.parse(readFileSync(join(claudeDirectory, "settings.json"), "utf8"));
  assert.equal(updatedCodex.custom.spacing, true);
  assert.equal(updatedCodex.hooks.UserPromptSubmit[0].hooks[0].command, "cmux hooks feed --source codex");
  assert.equal(updatedClaude.hooks.Stop[0].hooks[0].command, "/opt/acme/stop");
  assert.equal(result.hookResults[0].cmuxDetected, true);

  const installedStatus = await status(
    {},
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner: fakeRunner() },
  );
  assert.deepEqual(installedStatus.hooks.map(({ provider, state, configured }) => [provider, state, configured]), [
    ["codex", "trust-required", true],
    ["claude", "configured", true],
  ]);
  assert.equal(installedStatus.agentHealth, "ready");
  assert.equal(installedStatus.binaries.nextClient, true);

  const codexBackup = readdirSync(codexDirectory).find((name) => name.includes(".measurably-backup-"));
  const claudeBackup = readdirSync(claudeDirectory).find((name) => name.includes(".measurably-backup-"));
  assert.deepEqual(readFileSync(join(codexDirectory, codexBackup)), codexBytes);
  assert.deepEqual(readFileSync(join(claudeDirectory, claudeBackup)), claudeBytes);

  await uninstall(
    { apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner: fakeRunner() },
  );
  const afterCodexUninstall = readFileSync(join(codexDirectory, "hooks.json"), "utf8");
  const afterClaudeUninstall = readFileSync(join(claudeDirectory, "settings.json"), "utf8");
  assert.match(afterCodexUninstall, /cmux hooks feed --source codex/u);
  assert.doesNotMatch(afterCodexUninstall, /dev\.measurably\.hook-v1/u);
  assert.match(afterClaudeUninstall, /\/opt\/acme\/stop/u);
  assert.doesNotMatch(afterClaudeUninstall, /dev\.measurably\.hook-v1/u);
});

test("macOS config uses a per-user LaunchAgent and restrictive umask", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const macEnvironment = { TMPDIR: join(ctx.home, "Library", "Caches", "TemporaryItems") };
  const result = await install(
    { ...ctx.options, apply: true },
    { platform: "darwin", homeDirectory: ctx.home, env: macEnvironment, runner, manager: fakeManager(), uid: 501 },
  );
  const plist = readFileSync(result.paths.servicePath, "utf8");
  assert.match(plist, /<key>Label<\/key><string>dev\.measurably\.agent<\/string>/u);
  assert.match(plist, /<key>Umask<\/key><integer>63<\/integer>/u);
  assert.deepEqual(runner.calls.slice(-4), [
    ["launchctl", ["bootstrap", "gui/501", result.paths.servicePath]],
    ["launchctl", ["kickstart", "-k", "gui/501/dev.measurably.agent"]],
    ["launchctl", ["print", "gui/501/dev.measurably.agent"]],
    [result.files.nextClient, ["agent-health"]],
  ]);
});

test("status is read-only and uninstall removes owned runtime while retaining user data", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
  );
  writeFileSync(installed.paths.databasePath, "encrypted", { mode: 0o600 });
  const beforeCalls = runner.calls.length;
  const report = await status(
    {},
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
  );
  assert.equal(report.state, "installed");
  assert.equal(report.database, "present");
  assert.equal(runner.calls.length, beforeCalls + 2);

  const removed = await uninstall(
    { apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
  );
  assert.equal(existsSync(installed.paths.installRoot), false);
  assert.equal(existsSync(installed.paths.servicePath), false);
  assert.equal(readFileSync(installed.paths.databasePath, "utf8"), "encrypted");
  assert.equal(removed.retainedData, true);
  assert.deepEqual(manager.calls.filter(([action]) => action === "uninstall").map(([, input]) => input.provider), ["codex", "claude"]);
});

test("uninstall leaves unmanifested files in the dedicated install directory", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
  );
  const unrelated = join(installed.paths.installRoot, "keep-me.txt");
  writeFileSync(unrelated, "not owned by manifest", { mode: 0o600 });
  await uninstall(
    { apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
  );
  assert.equal(readFileSync(unrelated, "utf8"), "not owned by manifest");
  assert.equal(existsSync(installed.paths.installRoot), true);
  assert.equal(existsSync(installed.files.agent), false);
});

test("service-start failure restores byte-exact hook state and removes partial runtime", async () => {
  const ctx = fixture();
  const runner = fakeRunner((command, args) => (
    command === "systemctl" && args.join(" ") === "--user enable --now measurably-agent.service"
  ));
  let failure;
  try {
    await install(
      { ...ctx.options, apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, nodePath: process.execPath },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "service_enable_failed");
  assert.deepEqual(failure?.rollback, {
    attempted: true,
    service_restored: true,
    hook_configs_restored: true,
    install_files_restored: true,
    data_retained: true,
    credentials_retained: true,
  });
  const paths = pathsFor({ platform: "linux", homeDirectory: ctx.home, env: {} });
  assert.equal(existsSync(paths.servicePath), false);
  assert.equal(existsSync(paths.installRoot), false);
  assert.equal(existsSync(join(ctx.home, ".codex", "hooks.json")), false);
  assert.equal(existsSync(join(ctx.home, ".claude", "settings.json")), false);
  assert.equal(existsSync(join(ctx.home, ".measurably", "hook-installations.json")), false);
  assert.equal(existsSync(paths.dataDirectory), true);
});

test("rollback refuses to overwrite a concurrent hook-config change and reports partial state", async () => {
  const ctx = fixture();
  const plan = createPlan(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {} },
  );
  const codexSettings = join(ctx.home, ".codex", "hooks.json");
  const runner = fakeRunner((command, args) => {
    if (command !== plan.files.nextClient || args[0] !== "agent-health") return false;
    const value = JSON.parse(readFileSync(codexSettings, "utf8"));
    value.concurrent_user_change = true;
    writeFileSync(codexSettings, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    return true;
  });
  let failure;
  try {
    await install(
      { ...ctx.options, apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, nodePath: process.execPath },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "agent_health_failed");
  assert.equal(failure?.rollback?.hook_configs_restored, false);
  assert.equal(failure?.rollback?.install_files_restored, true);
  const preserved = JSON.parse(readFileSync(codexSettings, "utf8"));
  assert.equal(preserved.concurrent_user_change, true);
  assert.match(JSON.stringify(preserved), /dev\.measurably\.hook-v1/u);
});

test("a between-provider concurrent edit is not adopted as installer-owned rollback state", async () => {
  const ctx = fixture();
  const baseManager = await import(`${pathToFileURL(realManager).href}?between-provider=${Date.now()}`);
  const codexSettings = join(ctx.home, ".codex", "hooks.json");
  const manager = {
    ...baseManager,
    installHook(input) {
      if (input.provider === "claude") {
        const value = JSON.parse(readFileSync(codexSettings, "utf8"));
        value.changed_between_providers = true;
        writeFileSync(codexSettings, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
      }
      return baseManager.installHook(input);
    },
  };
  const plan = createPlan(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {} },
  );
  const runner = fakeRunner((command, args) => command === plan.files.nextClient && args[0] === "agent-health");
  let failure;
  try {
    await install(
      { ...ctx.options, apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.rollback?.hook_configs_restored, false);
  const preserved = JSON.parse(readFileSync(codexSettings, "utf8"));
  assert.equal(preserved.changed_between_providers, true);
});

test("status reports a corrupt install manifest instead of trusting its existence", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
  );
  writeFileSync(installed.files.manifest, "{not-json", { mode: 0o600 });
  const report = await status({}, { platform: "linux", homeDirectory: ctx.home, env: {}, runner });
  assert.equal(report.state, "invalid-install");
  assert.deepEqual(report.manifest, { valid: false, error: "install_manifest_invalid" });
  assert.equal(report.binaries.nextClient, false);
  assert.equal(report.agentHealth, "not-checked");
});

test("applied uninstall without a valid install manifest makes no changes", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const codexDirectory = join(ctx.home, ".codex");
  mkdirSync(codexDirectory, { recursive: true });
  const config = Buffer.from('{"hooks":{"UserPromptSubmit":[]}}\n');
  writeFileSync(join(codexDirectory, "hooks.json"), config, { mode: 0o600 });
  await assert.rejects(
    uninstall(
      { apply: true, hookManager: ctx.options.hookManager },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
    ),
    /install_manifest_missing/u,
  );
  assert.deepEqual(readFileSync(join(codexDirectory, "hooks.json")), config);
  assert.equal(runner.calls.length, 0);
  assert.equal(manager.calls.length, 0);
});

test("second-provider uninstall failure restores the first hook and restarts the service", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, nodePath: process.execPath },
  );
  const baseManager = await import(`${pathToFileURL(realManager).href}?uninstall-failure=${Date.now()}`);
  const manager = {
    ...baseManager,
    uninstallHook(input) {
      if (input.provider === "claude") throw new Error("simulated_second_provider_failure");
      return baseManager.uninstallHook(input);
    },
  };
  const tracked = [
    join(ctx.home, ".codex", "hooks.json"),
    join(ctx.home, ".claude", "settings.json"),
    join(ctx.home, ".measurably", "hook-installations.json"),
  ];
  const before = new Map(tracked.map((filePath) => [filePath, readFileSync(filePath)]));
  let failure;
  try {
    await uninstall(
      { apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "uninstall_failed");
  assert.equal(failure?.rollback?.hook_configs_restored, true);
  assert.equal(failure?.rollback?.service_restored, true);
  for (const filePath of tracked) assert.deepEqual(readFileSync(filePath), before.get(filePath));
  assert.equal(existsSync(installed.files.agent), true);
  assert.equal(existsSync(installed.paths.servicePath), true);
});

test("concurrent service edit after stop is preserved and the modified unit is never restarted", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner, nodePath: process.execPath },
  );
  const baseManager = await import(`${pathToFileURL(realManager).href}?service-race=${Date.now()}`);
  const manager = {
    ...baseManager,
    uninstallHook(input) {
      const result = baseManager.uninstallHook(input);
      if (input.provider === "claude") {
        const changed = `${readFileSync(installed.paths.servicePath, "utf8")}ExecStartPost=/usr/bin/false\n`;
        writeFileSync(installed.paths.servicePath, changed, { mode: 0o600 });
      }
      return result;
    },
  };
  const callsBefore = runner.calls.length;
  let failure;
  try {
    await uninstall(
      { apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "concurrent_service_change");
  assert.equal(failure?.rollback?.hook_configs_restored, true);
  assert.equal(failure?.rollback?.service_restored, false);
  assert.match(readFileSync(installed.paths.servicePath, "utf8"), /ExecStartPost=\/usr\/bin\/false/u);
  assert.equal(existsSync(installed.files.agent), true);
  const afterStopCalls = runner.calls.slice(callsBefore);
  assert.equal(afterStopCalls.some(([command, args]) => (
    command === "systemctl" && args.join(" ") === "--user enable --now measurably-agent.service"
  )), false);
});

for (const failingStage of [0, 1]) {
  test(`runtime staging failure at index ${failingStage} restores every exact owned path`, async () => {
    const ctx = fixture();
    const runner = fakeRunner();
    const manager = fakeManager();
    const context = { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager };
    const installed = await install({ ...ctx.options, apply: true }, context);
    const tracked = [
      installed.paths.servicePath,
      ...Object.values(installed.files),
    ];
    const before = new Map(tracked.map((filePath) => [filePath, readFileSync(filePath)]));
    let failure;
    try {
      await uninstall(
        { apply: true },
        {
          ...context,
          _afterRuntimeStage({ index }) {
            if (index === failingStage) throw new Error("simulated_staging_failure");
          },
        },
      );
    } catch (error) {
      failure = error;
    }
    assert.equal(failure?.message, "uninstall_failed");
    assert.equal(failure?.rollback?.runtime_restored, true);
    assert.equal(failure?.rollback?.runtime_retained, true);
    assert.equal(failure?.rollback?.service_restored, true);
    for (const filePath of tracked) assert.deepEqual(readFileSync(filePath), before.get(filePath));
  });
}

test("recreated original path blocks commit and preserves external bytes plus recovery quarantine", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const context = { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager };
  const installed = await install({ ...ctx.options, apply: true }, context);
  const external = Buffer.from("external replacement bytes\n");
  const callsBefore = runner.calls.length;
  let failure;
  try {
    await uninstall(
      { apply: true },
      {
        ...context,
        _afterRuntimeStage({ index, original }) {
          if (index === 0) writeFileSync(original, external, { mode: 0o600, flag: "wx" });
        },
      },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "runtime_original_recreated");
  assert.equal(failure?.rollback?.runtime_restored, false);
  assert.equal(failure?.rollback?.runtime_retained, false);
  assert.equal(failure?.rollback?.service_restored, false);
  assert.equal(failure?.rollback?.recovery_quarantines_retained, 1);
  assert.equal(failure?.rollback?.manual_recovery_required, true);
  assert.deepEqual(readFileSync(installed.paths.servicePath), external);
  const serviceName = installed.paths.servicePath.split("/").at(-1);
  const serviceDirectory = installed.paths.servicePath.slice(0, -(serviceName.length + 1));
  const residue = readdirSync(serviceDirectory).filter((name) => name.startsWith(`${serviceName}.measurably-quarantine-`));
  assert.equal(residue.length, 1);
  const uninstallCalls = runner.calls.slice(callsBefore);
  assert.equal(uninstallCalls.some(([command, args]) => (
    command === "systemctl" && args.join(" ") === "--user daemon-reload"
  )), false);
});

test("install rollback never restarts a concurrently modified service unit", async () => {
  const ctx = fixture();
  const manager = fakeManager();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner: fakeRunner(), manager },
  );
  const runner = fakeRunner((command, args) => {
    if (command !== installed.files.nextClient || args[0] !== "agent-health") return false;
    const changed = `${readFileSync(installed.paths.servicePath, "utf8")}ExecStartPost=/usr/bin/false\n`;
    writeFileSync(installed.paths.servicePath, changed, { mode: 0o600 });
    return true;
  });
  let failure;
  try {
    await install(
      { ...ctx.options, apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "agent_health_failed");
  assert.equal(failure?.rollback?.service_restored, false);
  assert.equal(failure?.rollback?.install_files_restored, false);
  assert.match(readFileSync(installed.paths.servicePath, "utf8"), /ExecStartPost=\/usr\/bin\/false/u);
  const starts = runner.calls.filter(([command, args]) => (
    command === "systemctl" && args.join(" ") === "--user enable --now measurably-agent.service"
  ));
  assert.equal(starts.length, 1);
});

test("concurrent runtime replacement before start is preserved and prevents applied install", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const plan = createPlan(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {} },
  );
  const external = Buffer.from("external runtime replacement\n");
  let failure;
  try {
    await install(
      { ...ctx.options, apply: true },
      {
        platform: "linux",
        homeDirectory: ctx.home,
        env: {},
        runner,
        manager,
        _beforeServiceStart() {
          writeFileSync(plan.files.nextClient, external, { mode: 0o700 });
        },
      },
    );
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.message, "concurrent_runtime_change");
  assert.equal(failure?.rollback?.install_files_restored, false);
  assert.deepEqual(readFileSync(plan.files.nextClient), external);
  assert.equal(existsSync(plan.files.manifest), false);
  assert.equal(runner.calls.some(([command, args]) => (
    command === "systemctl" && args.join(" ") === "--user enable --now measurably-agent.service"
  )), false);
});

test("live setup-operation lock rejects a cooperating install before mutation", async () => {
  const ctx = fixture();
  const lockDirectory = join(ctx.home, ".measurably");
  mkdirSync(lockDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(lockDirectory, "setup-operation.lock"),
    `${JSON.stringify({ schema_version: "setup-lock.1", pid: 4242, started_at_ms: 900_000 })}\n`,
    { mode: 0o600 },
  );
  const runner = fakeRunner();
  await assert.rejects(
    install(
      { ...ctx.options, apply: true },
      {
        platform: "linux",
        homeDirectory: ctx.home,
        env: {},
        runner,
        manager: fakeManager(),
        now: () => 1_000_000,
        isProcessAlive: () => true,
      },
    ),
    /setup_locked/u,
  );
  assert.equal(runner.calls.length, 0);
});

test("dead old setup-operation lock is atomically quarantined before install", async () => {
  const ctx = fixture();
  const lockDirectory = join(ctx.home, ".measurably");
  mkdirSync(lockDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(lockDirectory, "setup-operation.lock"),
    `${JSON.stringify({ schema_version: "setup-lock.1", pid: 4242, started_at_ms: 1 })}\n`,
    { mode: 0o600 },
  );
  await install(
    { ...ctx.options, apply: true },
    {
      platform: "linux",
      homeDirectory: ctx.home,
      env: {},
      runner: fakeRunner(),
      manager: fakeManager(),
      now: () => 1_000_000,
      isProcessAlive: () => false,
    },
  );
  const lockFiles = readdirSync(lockDirectory);
  assert.equal(lockFiles.includes("setup-operation.lock"), false);
  assert.equal(lockFiles.some((name) => name.startsWith("setup-operation.lock.measurably-quarantine-")), true);
});

test("an unowned pre-existing service file is refused before mutation", async () => {
  const ctx = fixture();
  const macEnvironment = { TMPDIR: join(ctx.home, "Library", "Caches", "TemporaryItems") };
  const paths = pathsFor({ platform: "darwin", homeDirectory: ctx.home, env: macEnvironment });
  mkdirSync(join(ctx.home, "Library", "LaunchAgents"), { recursive: true });
  const original = Buffer.from("unrelated service bytes\n");
  writeFileSync(paths.servicePath, original, { mode: 0o600 });
  const runner = fakeRunner();
  await assert.rejects(
    install(
      { ...ctx.options, apply: true },
      { platform: "darwin", homeDirectory: ctx.home, env: macEnvironment, runner, manager: fakeManager(), uid: 501 },
    ),
    /service_file_unmanaged/u,
  );
  assert.deepEqual(readFileSync(paths.servicePath), original);
  assert.equal(existsSync(paths.installRoot), false);
  assert.equal(runner.calls.length, 0);
});

test("any modified service bytes are unmanaged and never replaced during update", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const context = { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager };
  const first = await install({ ...ctx.options, apply: true }, context);
  const changed = Buffer.from(`${readFileSync(first.paths.servicePath, "utf8")}ExecStartPost=/usr/bin/false\n`);
  writeFileSync(first.paths.servicePath, changed, { mode: 0o600 });
  const callsBefore = runner.calls.length;
  await assert.rejects(
    install({ ...ctx.options, apply: true }, context),
    /service_file_unmanaged/u,
  );
  assert.deepEqual(readFileSync(first.paths.servicePath), changed);
  assert.equal(runner.calls.length, callsBefore);
});

test("modified service bytes block uninstall before hooks or files are removed", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const manager = fakeManager();
  const context = { platform: "linux", homeDirectory: ctx.home, env: {}, runner, manager };
  const installed = await install({ ...ctx.options, apply: true }, context);
  const modified = Buffer.from(`${readFileSync(installed.paths.servicePath, "utf8")}ExecStartPost=/usr/bin/false\n`);
  writeFileSync(installed.paths.servicePath, modified, { mode: 0o600 });
  const hookCallsBefore = manager.calls.length;
  await assert.rejects(uninstall({ apply: true }, context), /service_file_unmanaged/u);
  assert.deepEqual(readFileSync(installed.paths.servicePath), modified);
  assert.equal(existsSync(installed.files.agent), true);
  assert.equal(manager.calls.length, hookCallsBefore);
});

test("failed owned-service stop aborts upgrade before files or hooks change", async () => {
  const ctx = fixture();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner: fakeRunner(), nodePath: process.execPath },
  );
  const tracked = [
    ...Object.values(installed.files),
    installed.paths.servicePath,
    join(ctx.home, ".codex", "hooks.json"),
    join(ctx.home, ".claude", "settings.json"),
    join(ctx.home, ".measurably", "hook-installations.json"),
  ];
  const before = new Map(tracked.map((filePath) => [filePath, readFileSync(filePath)]));
  const runner = fakeRunner((command, args) => (
    command === "systemctl" && args.join(" ") === "--user stop measurably-agent.service"
  ));
  await assert.rejects(
    install(
      { ...ctx.options, apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner, nodePath: process.execPath },
    ),
    /service_stop_failed/u,
  );
  for (const filePath of tracked) assert.deepEqual(readFileSync(filePath), before.get(filePath));
});

test("failed owned-service stop aborts uninstall before files or hooks change", async () => {
  const ctx = fixture();
  const installed = await install(
    { ...ctx.options, apply: true },
    { platform: "linux", homeDirectory: ctx.home, env: {}, runner: fakeRunner(), nodePath: process.execPath },
  );
  const tracked = [
    ...Object.values(installed.files),
    installed.paths.servicePath,
    join(ctx.home, ".codex", "hooks.json"),
    join(ctx.home, ".claude", "settings.json"),
    join(ctx.home, ".measurably", "hook-installations.json"),
  ];
  const before = new Map(tracked.map((filePath) => [filePath, readFileSync(filePath)]));
  const runner = fakeRunner((command, args) => (
    command === "systemctl" && args.join(" ") === "--user stop measurably-agent.service"
  ));
  await assert.rejects(
    uninstall(
      { apply: true },
      { platform: "linux", homeDirectory: ctx.home, env: {}, runner },
    ),
    /service_stop_failed/u,
  );
  for (const filePath of tracked) assert.deepEqual(readFileSync(filePath), before.get(filePath));
});

test("Windows fails closed without filesystem or command mutation", async () => {
  const ctx = fixture();
  const runner = fakeRunner();
  const before = readdirSync(ctx.home);
  await assert.rejects(
    install({ ...ctx.options, apply: true }, { platform: "win32", homeDirectory: ctx.home, runner }),
    /unsupported_platform/u,
  );
  assert.deepEqual(readdirSync(ctx.home), before);
  assert.equal(runner.calls.length, 0);
  const report = await status({}, { platform: "win32", homeDirectory: ctx.home, runner });
  assert.deepEqual(report, {
    schema_version: "measurably-local-source-install.1",
    action: "status",
    platform: "win32",
    state: "unsupported",
    mutated: false,
  });
});

test("service renderers quote paths rather than invoking a shell", () => {
  const value = {
    files: { agent: "/Users/Test User/bin/measurably-agent" },
    paths: {
      databasePath: "/Users/Test User/data/events.db",
      logDirectory: "/Users/Test User/logs",
      runtimeRoot: "/Users/Test User/tmp/",
    },
  };
  assert.match(systemdUnit(value), /ExecStart="\/Users\/Test User\/bin\/measurably-agent" serve --database "\/Users\/Test User\/data\/events.db"/u);
  assert.match(launchdPlist(value), /<string>\/Users\/Test User\/bin\/measurably-agent<\/string>/u);
});
