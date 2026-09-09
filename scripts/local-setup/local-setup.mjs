import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { loadPreparedSourceSet } from "./prepared-source-build.mjs";

const INSTALL_SCHEMA = "measurably-local-source-install.1";
const SERVICE_LABEL = "dev.measurably.agent";
const LINUX_SERVICE = "measurably-agent.service";
const SETUP_LOCK_STALE_MS = 5 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 10_000;
const CREDENTIAL_TIMEOUT_MS = 30_000;
const HEALTH_TIMEOUT_MS = 5_000;
const HEALTH_RETRY_INTERVAL_MS = 100;
const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024;
const INPUT_KEYS = Object.freeze([
  "agent",
  "nextClient",
  "codexClient",
  "claudeClient",
  "hookBridge",
  "hookManager",
]);
const BINARY_INPUT_KEYS = Object.freeze(["agent", "nextClient", "codexClient", "claudeClient"]);

export class LocalSetupError extends Error {
  constructor(code, rollback = null) {
    super(code);
    this.name = "LocalSetupError";
    this.code = code;
    this.rollback = rollback;
  }
}

function fail(code) {
  throw new LocalSetupError(code);
}

function assertAbsolute(value, name) {
  if (typeof value !== "string" || !isAbsolute(value)) fail(`${name}_absolute_path_required`);
}

function assertPlainFile(filePath, name, executable = false) {
  assertAbsolute(filePath, name);
  if (!existsSync(filePath)) fail(`${name}_not_found`);
  const metadata = lstatSync(filePath);
  if (metadata.isSymbolicLink() || !metadata.isFile()) fail(`${name}_plain_file_required`);
  if (executable && process.platform !== "win32" && (metadata.mode & 0o111) === 0) {
    fail(`${name}_not_executable`);
  }
}

function assertSafeDirectory(directory, name) {
  assertAbsolute(directory, name);
  if (!existsSync(directory)) return;
  const metadata = lstatSync(directory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) fail(`${name}_unsafe`);
}

function xml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function systemdQuote(value) {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function atomicWrite(filePath, contents, mode = 0o600) {
  ensureDirectory(dirname(filePath));
  if (existsSync(filePath)) {
    const metadata = lstatSync(filePath);
    if (metadata.isSymbolicLink() || !metadata.isFile()) fail("write_target_unsafe");
  }
  const temporary = `${filePath}.measurably-${process.pid}-${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, contents, { encoding: "utf8", mode, flag: "wx" });
    chmodSync(temporary, mode);
    renameSync(temporary, filePath);
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
  }
}

function ensureDirectory(directory) {
  assertSafeDirectory(directory, "directory");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
}

function mkdirPrivate(directory) {
  ensureDirectory(directory);
  chmodSync(directory, 0o700);
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function acquireSetupLock(homeDirectory, context = {}) {
  const directory = join(homeDirectory, ".measurably");
  const lockPath = join(directory, "setup-operation.lock");
  const directoryCreated = !existsSync(directory);
  mkdirPrivate(directory);
  const now = context.now ?? Date.now;
  const pid = context.pid ?? process.pid;
  const isAlive = context.isProcessAlive ?? processAlive;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let descriptor;
    try {
      descriptor = openSync(
        lockPath,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW || 0),
        0o600,
      );
      writeFileSync(descriptor, `${JSON.stringify({ schema_version: "setup-lock.1", pid, started_at_ms: now() })}\n`);
      fsyncSync(descriptor);
      const metadata = fstatSync(descriptor);
      closeSync(descriptor);
      return { lockPath, directory, directoryCreated, device: metadata.dev, inode: metadata.ino };
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      if (error?.code !== "EEXIST") throw error;
    }

    const before = lstatSync(lockPath);
    if (before.isSymbolicLink() || !before.isFile() || before.uid !== process.getuid()) fail("setup_lock_unsafe");
    let owner;
    try {
      const bytes = readFileSync(lockPath);
      if (bytes.length > 1024) fail("setup_lock_unsafe");
      owner = JSON.parse(bytes.toString("utf8"));
    } catch (error) {
      if (error instanceof LocalSetupError) throw error;
      fail("setup_lock_unsafe");
    }
    const stale = owner?.schema_version === "setup-lock.1"
      && Number.isSafeInteger(owner.pid)
      && owner.pid > 0
      && Number.isSafeInteger(owner.started_at_ms)
      && now() - owner.started_at_ms >= SETUP_LOCK_STALE_MS
      && !isAlive(owner.pid);
    if (!stale) fail("setup_locked");
    const after = lstatSync(lockPath);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size) fail("setup_locked");
    try {
      renameSync(lockPath, quarantinePath(lockPath, owner.pid));
    } catch {
      fail("setup_locked");
    }
  }
  fail("setup_locked");
}

function releaseSetupLock(lock) {
  try {
    const current = lstatSync(lock.lockPath);
    if (!current.isSymbolicLink() && current.isFile() && current.dev === lock.device && current.ino === lock.inode) {
      unlinkSync(lock.lockPath);
    }
  } catch {
    // Never remove a replacement lock and never mask the operation result.
  }
  if (lock.directoryCreated) {
    try {
      removeEmpty(lock.directory);
    } catch {
      // A concurrent owner or new manifest keeps the shared directory alive.
    }
  }
}

function copyPrivate(
  source,
  destination,
  mode,
  expectedSourceSha256 = null,
  mismatchCode = "source_rebuild_handoff_required",
) {
  mkdirPrivate(dirname(destination));
  if (existsSync(destination) && lstatSync(destination).isSymbolicLink()) fail("install_target_symlink_refused");
  const temporary = `${destination}.measurably-${process.pid}-${Date.now()}.tmp`;
  try {
    copyFileSync(source, temporary);
    chmodSync(temporary, mode);
    if (expectedSourceSha256 && sha256(readFileSync(temporary)) !== expectedSourceSha256) {
      fail(mismatchCode);
    }
    renameSync(temporary, destination);
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
  }
}

function snapshotFile(filePath) {
  if (!existsSync(filePath)) return null;
  const metadata = lstatSync(filePath);
  if (metadata.isSymbolicLink() || !metadata.isFile()) fail("install_target_unsafe");
  return { bytes: readFileSync(filePath), mode: metadata.mode & 0o777 };
}

function snapshotsEqual(first, second) {
  if (first === null || second === null) return first === second;
  return first.mode === second.mode && first.bytes.equals(second.bytes);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function artifactRecord(filePath) {
  const snapshot = snapshotFile(filePath);
  if (!snapshot) fail("install_target_missing");
  return { path: filePath, sha256: sha256(snapshot.bytes), mode: snapshot.mode };
}

function artifactMatches(record) {
  try {
    const snapshot = snapshotFile(record.path);
    return Boolean(snapshot)
      && snapshot.mode === record.mode
      && sha256(snapshot.bytes) === record.sha256;
  } catch {
    return false;
  }
}

function snapshotsMatchPaths(filePaths, expected) {
  return filePaths.every((filePath) => {
    try {
      return snapshotsEqual(snapshotFile(filePath), expected.get(filePath));
    } catch {
      return false;
    }
  });
}

function restoreFile(filePath, snapshot) {
  if (snapshot) {
    ensureDirectory(dirname(filePath));
    const temporary = `${filePath}.measurably-restore-${process.pid}-${Date.now()}.tmp`;
    writeFileSync(temporary, snapshot.bytes, { mode: snapshot.mode, flag: "wx" });
    chmodSync(temporary, snapshot.mode);
    renameSync(temporary, filePath);
  } else if (existsSync(filePath)) {
    const metadata = lstatSync(filePath);
    if (metadata.isSymbolicLink() || metadata.isFile()) rmSync(filePath, { force: true });
  }
}

function removeEmpty(directory) {
  if (!existsSync(directory)) return;
  const metadata = lstatSync(directory);
  if (!metadata.isSymbolicLink() && metadata.isDirectory() && readdirSync(directory).length === 0) {
    rmdirSync(directory);
  }
}

function quarantinePath(filePath, sequence) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = `${filePath}.measurably-quarantine-${process.pid}-${sequence}-${attempt}`;
    if (!existsSync(candidate)) return candidate;
  }
  fail("quarantine_name_exhausted");
}

function restoreStagedFiles(staged) {
  let restored = true;
  for (const entry of [...staged].reverse()) {
    try {
      if (!existsSync(entry.quarantine) || existsSync(entry.original)) {
        restored = false;
        continue;
      }
      const metadata = lstatSync(entry.quarantine);
      if (metadata.isSymbolicLink() || !metadata.isFile()) {
        restored = false;
        continue;
      }
      renameSync(entry.quarantine, entry.original);
    } catch {
      restored = false;
    }
  }
  return restored;
}

export function pathsFor({ platform, homeDirectory, env = {} }) {
  assertAbsolute(homeDirectory, "home");
  if (platform === "darwin") {
    if (!env.TMPDIR || !isAbsolute(env.TMPDIR)) fail("tmpdir_absolute_path_required");
    const support = join(homeDirectory, "Library", "Application Support", "Measurably");
    return {
      installRoot: join(support, "source-install"),
      dataDirectory: join(support, "data"),
      databasePath: join(support, "data", "events.db"),
      servicePath: join(homeDirectory, "Library", "LaunchAgents", `${SERVICE_LABEL}.plist`),
      logDirectory: join(homeDirectory, "Library", "Logs", "Measurably"),
      runtimeRoot: env.TMPDIR,
    };
  }
  if (platform === "linux") {
    const dataBase = env.XDG_DATA_HOME || join(homeDirectory, ".local", "share");
    const configBase = env.XDG_CONFIG_HOME || join(homeDirectory, ".config");
    if (!isAbsolute(dataBase) || !isAbsolute(configBase)) fail("xdg_absolute_paths_required");
    return {
      installRoot: join(homeDirectory, ".local", "lib", "measurably"),
      dataDirectory: join(dataBase, "measurably"),
      databasePath: join(dataBase, "measurably", "events.db"),
      servicePath: join(configBase, "systemd", "user", LINUX_SERVICE),
      logDirectory: null,
      runtimeRoot: null,
    };
  }
  fail("unsupported_platform");
}

function installedFiles(paths) {
  return {
    agent: join(paths.installRoot, "bin", "measurably-agent"),
    nextClient: join(paths.installRoot, "bin", "measurably-next"),
    codexClient: join(paths.installRoot, "bin", "measurably-codex-hook-client"),
    claudeClient: join(paths.installRoot, "bin", "measurably-claude-hook-client"),
    hookBridge: join(paths.installRoot, "lib", "hook-bridge.mjs"),
    hookManager: join(paths.installRoot, "lib", "hook-config.mjs"),
    manifest: join(paths.installRoot, "install-manifest.json"),
  };
}

export function launchdPlist({ files, paths }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(files.agent)}</string><string>serve</string><string>--database</string><string>${xml(paths.databasePath)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>Umask</key><integer>63</integer>
  <key>EnvironmentVariables</key><dict><key>TMPDIR</key><string>${xml(paths.runtimeRoot)}</string></dict>
  <key>StandardOutPath</key><string>${xml(join(paths.logDirectory, "agent.stdout.log"))}</string>
  <key>StandardErrorPath</key><string>${xml(join(paths.logDirectory, "agent.stderr.log"))}</string>
</dict>
</plist>
`;
}

export function systemdUnit({ files, paths }) {
  return `[Unit]
Description=Measurably local prompt intelligence agent
After=graphical-session.target

[Service]
Type=simple
UMask=0077
ExecStart=${systemdQuote(files.agent)} serve --database ${systemdQuote(paths.databasePath)}
Restart=on-failure
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
`;
}

function serviceIsOwned(plan, contents) {
  const canonical = plan.platform === "darwin" ? launchdPlist(plan) : systemdUnit(plan);
  return Buffer.from(contents).equals(Buffer.from(canonical));
}

function canonicalServicePresent(plan) {
  try {
    if (!existsSync(plan.paths.servicePath)) return false;
    const metadata = lstatSync(plan.paths.servicePath);
    return !metadata.isSymbolicLink()
      && metadata.isFile()
      && (metadata.mode & 0o777) === 0o600
      && serviceIsOwned(plan, readFileSync(plan.paths.servicePath, "utf8"));
  } catch {
    return false;
  }
}

function readManifest(files, paths, platform) {
  if (!existsSync(files.manifest)) return null;
  const metadata = lstatSync(files.manifest);
  if (metadata.isSymbolicLink() || !metadata.isFile() || (metadata.mode & 0o777) !== 0o600) {
    fail("install_manifest_invalid");
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(files.manifest, "utf8"));
  } catch {
    fail("install_manifest_invalid");
  }
  const expectedOwned = Object.values(files).filter((value) => value !== files.manifest).sort();
  const artifactPaths = Array.isArray(manifest?.runtime_artifacts)
    ? manifest.runtime_artifacts.map((record) => record?.path).sort()
    : [];
  if (
    manifest?.schema_version !== INSTALL_SCHEMA
    || manifest.platform !== platform
    || manifest.service_path !== paths.servicePath
    || manifest.database_path !== paths.databasePath
    || !Array.isArray(manifest.installed_files)
    || JSON.stringify([...manifest.installed_files].sort()) !== JSON.stringify(expectedOwned)
    || JSON.stringify(artifactPaths) !== JSON.stringify(expectedOwned)
    || manifest.runtime_artifacts.some((record) => (
      !record
      || typeof record !== "object"
      || !/^[a-f0-9]{64}$/u.test(record.sha256)
      || !Number.isSafeInteger(record.mode)
      || record.mode < 0
      || record.mode > 0o777
    ))
    || !/^[a-f0-9]{64}$/u.test(manifest.service_sha256)
  ) {
    fail("install_manifest_invalid");
  }
  for (const filePath of manifest.installed_files) {
    if (dirname(dirname(filePath)) !== paths.installRoot) fail("install_manifest_invalid");
  }
  const plan = { platform, paths, files };
  const canonicalService = platform === "darwin" ? launchdPlist(plan) : systemdUnit(plan);
  if (manifest.service_sha256 !== sha256(Buffer.from(canonicalService))) fail("install_manifest_invalid");
  return manifest;
}

function sourceArtifactRequiresMacosHandoff(plan, options, manifest) {
  if (plan.platform !== "darwin" || !manifest) return false;
  const expectedByPath = new Map(
    manifest.runtime_artifacts.map((artifact) => [artifact.path, artifact.sha256]),
  );
  return [
    [plan.files.agent, options.agent],
    [plan.files.nextClient, options.nextClient],
    [plan.files.codexClient, options.codexClient],
    [plan.files.claudeClient, options.claudeClient],
  ].some(([installedPath, sourcePath]) => (
    sha256(readFileSync(sourcePath)) !== expectedByPath.get(installedPath)
  ));
}

function preflightOwnedTargets(plan, options) {
  if (existsSync(plan.paths.installRoot)) {
    assertSafeDirectory(plan.paths.installRoot, "install_root");
  }
  const manifest = readManifest(plan.files, plan.paths, plan.platform);
  if (existsSync(plan.paths.installRoot)) {
    const entries = readdirSync(plan.paths.installRoot);
    if (entries.length > 0 && !manifest) fail("install_root_unmanaged");
  }
  if (manifest && !manifest.runtime_artifacts.every(artifactMatches)) {
    fail(plan.platform === "darwin" ? "source_rebuild_handoff_required" : "install_runtime_changed");
  }
  if (sourceArtifactRequiresMacosHandoff(plan, options, manifest)) {
    fail("source_rebuild_handoff_required");
  }
  if (existsSync(plan.paths.servicePath)) {
    const metadata = lstatSync(plan.paths.servicePath);
    if (metadata.isSymbolicLink() || !metadata.isFile()) fail("service_file_unmanaged");
    if (!canonicalServicePresent(plan)) {
      fail("service_file_unmanaged");
    }
  }
  return manifest;
}

function installManifest(plan) {
  const installed = Object.values(plan.files).filter((value) => value !== plan.files.manifest);
  const serviceContents = plan.platform === "darwin" ? launchdPlist(plan) : systemdUnit(plan);
  return {
    schema_version: INSTALL_SCHEMA,
    platform: plan.platform,
    service_path: plan.paths.servicePath,
    database_path: plan.paths.databasePath,
    installed_files: installed,
    runtime_artifacts: installed.map(artifactRecord),
    service_sha256: sha256(Buffer.from(serviceContents)),
  };
}

function resolveSourceOptions(options, platform) {
  if (platform !== "darwin") {
    if (options.preparedSet) fail("prepared_source_macos_only");
    return options;
  }
  if (!options.preparedSet) fail("prepared_source_manifest_required");
  if (BINARY_INPUT_KEYS.some((key) => options[key])) fail("prepared_source_conflicting_inputs");
  let prepared;
  try {
    prepared = loadPreparedSourceSet(options.preparedSet);
  } catch (error) {
    fail(error?.code || "prepared_source_manifest_invalid");
  }
  return {
    ...options,
    agent: prepared.agent.path,
    nextClient: prepared.clients.nextClient.path,
    codexClient: prepared.clients.codexClient.path,
    claudeClient: prepared.clients.claudeClient.path,
    preparedArtifacts: {
      agent: prepared.agent,
      nextClient: prepared.clients.nextClient,
      codexClient: prepared.clients.codexClient,
      claudeClient: prepared.clients.claudeClient,
    },
  };
}

function createResolvedPlan(options, context, platform, homeDirectory) {
  for (const key of INPUT_KEYS) assertAbsolute(options[key], key);
  const paths = pathsFor({ platform, homeDirectory, env: context.env ?? process.env });
  const files = installedFiles(paths);
  return {
    schema_version: INSTALL_SCHEMA,
    action: "install",
    mode: options.apply ? "apply" : "plan",
    platform,
    paths,
    files,
    prepared_set: options.preparedSet ?? null,
    prepared_source_artifacts: options.preparedArtifacts ?? null,
    hooks: ["codex", "claude"],
    credentials: ["core", "desktop", "source-clients"],
    user_data_policy: "retained_on_uninstall_by_default",
  };
}

export function createPlan(options, context = {}) {
  const platform = context.platform ?? process.platform;
  const homeDirectory = context.homeDirectory ?? homedir();
  if (platform === "win32") fail("unsupported_platform");
  if (platform !== "darwin" && platform !== "linux") fail("unsupported_platform");
  const resolved = resolveSourceOptions(options, platform);
  return createResolvedPlan(resolved, context, platform, homeDirectory);
}

export function runBoundedCommand(command, args, options = {}) {
  const requestedTimeoutMs = options.timeoutMs ?? COMMAND_TIMEOUT_MS;
  const timeoutMs = Number.isFinite(requestedTimeoutMs) && requestedTimeoutMs > 0
    ? Math.max(1, Math.floor(requestedTimeoutMs))
    : COMMAND_TIMEOUT_MS;
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    maxBuffer: MAX_COMMAND_OUTPUT_BYTES,
  });
  return {
    status: result.status,
    error: result.error,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    signal: result.signal,
    timedOut: result.error?.code === "ETIMEDOUT",
  };
}

function runChecked(runner, command, args, errorCode, timeoutMs = COMMAND_TIMEOUT_MS) {
  const result = runner(command, args, { timeoutMs });
  if (result?.timedOut) fail(errorCode.replace(/_failed$/u, "_timeout"));
  if (result?.error || result?.status !== 0) fail(errorCode);
}

function desktopCredentialState(result) {
  if (result?.timedOut || result?.error || result?.status !== 0) return "unavailable";
  try {
    const payload = JSON.parse((result.stdout || "").trim());
    const present = payload?.credentials?.adapter_desktop?.present;
    if (
      payload?.schema_version !== "credential-status.1"
      || payload?.status !== "ready"
      || payload?.operation !== "credentials_status"
      || typeof present !== "boolean"
    ) {
      return "unavailable";
    }
    return present ? "ready" : "missing";
  } catch {
    return "unavailable";
  }
}

function sleepMilliseconds(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function isTransientAgentUnavailable(result) {
  if (result?.status === 0 || result?.error || result?.timedOut) return false;
  try {
    const payload = JSON.parse((result?.stderr || "").trim());
    return Object.keys(payload).sort().join(",") === "code,status"
      && payload.status === "error"
      && payload.code === "agent_unavailable";
  } catch {
    return false;
  }
}

function serviceDomain(platform, context) {
  if (platform !== "darwin") return null;
  const uid = context.uid ?? (typeof process.getuid === "function" ? process.getuid() : null);
  if (!Number.isSafeInteger(uid) || uid < 0) fail("uid_unavailable");
  return `gui/${uid}`;
}

function queryService(runner, platform, context) {
  return platform === "darwin"
    ? runner("launchctl", ["print", `${serviceDomain(platform, context)}/${SERVICE_LABEL}`], {
      timeoutMs: COMMAND_TIMEOUT_MS,
    })
    : runner("systemctl", ["--user", "is-active", LINUX_SERVICE], { timeoutMs: COMMAND_TIMEOUT_MS });
}

function explicitlyInactive(platform, result) {
  if (result?.error) return false;
  if (platform === "linux") return result?.status === 3 || result?.status === 4;
  return result?.status !== 0
    && /could not find service|service[^\n]*not found|not loaded/iu.test(result?.stderr || "");
}

function stopOwnedService(runner, platform, paths, context) {
  const before = queryService(runner, platform, context);
  if (before?.timedOut) fail("service_state_timeout");
  if (before?.status !== 0) {
    if (explicitlyInactive(platform, before)) return false;
    fail("service_state_unavailable");
  }
  const stopped = platform === "darwin"
    ? runner("launchctl", ["bootout", serviceDomain(platform, context), paths.servicePath], {
      timeoutMs: COMMAND_TIMEOUT_MS,
    })
    : runner("systemctl", ["--user", "stop", LINUX_SERVICE], { timeoutMs: COMMAND_TIMEOUT_MS });
  if (stopped?.timedOut) fail("service_stop_timeout");
  const after = queryService(runner, platform, context);
  if (after?.timedOut) fail("service_stop_verification_timeout");
  if (stopped?.status !== 0 && !explicitlyInactive(platform, stopped) && !explicitlyInactive(platform, after)) {
    fail("service_stop_failed");
  }
  if (!explicitlyInactive(platform, after)) fail("service_stop_verification_failed");
  return true;
}

function startService(runner, platform, paths, context) {
  if (platform === "darwin") {
    const domain = serviceDomain(platform, context);
    // RunAtLoad + KeepAlive makes bootstrap the activation boundary. A
    // subsequent `kickstart -k` needlessly kills the just-started agent and
    // can block even after it is healthy (notably during Keychain access).
    runChecked(runner, "launchctl", ["bootstrap", domain, paths.servicePath], "service_enable_failed");
  } else {
    runChecked(runner, "systemctl", ["--user", "daemon-reload"], "service_reload_failed");
    runChecked(runner, "systemctl", ["--user", "enable", "--now", LINUX_SERVICE], "service_enable_failed");
  }
}

function verifyService(runner, platform, paths, files, context) {
  const state = queryService(runner, platform, context);
  if (state?.timedOut) fail("service_health_timeout");
  if (state?.status !== 0 || state?.error) fail("service_health_failed");
  // This is an authenticated IPC round trip using the separately provisioned
  // CLI adapter credential, not a process-presence check.
  const now = context._healthNow ?? (() => performance.now());
  const sleep = context._healthSleep ?? sleepMilliseconds;
  const deadline = now() + HEALTH_TIMEOUT_MS;
  while (true) {
    const remaining = deadline - now();
    if (remaining <= 0) fail("agent_health_timeout");
    const probeTimeoutMs = Math.max(1, Math.floor(remaining));
    const health = runner(files.nextClient, ["agent-health"], { timeoutMs: probeTimeoutMs });
    if (health?.timedOut) fail("agent_health_timeout");
    if (!health?.error && health?.status === 0) return;
    if (!isTransientAgentUnavailable(health)) fail("agent_health_failed");
    const retryDelay = Math.min(HEALTH_RETRY_INTERVAL_MS, deadline - now());
    if (retryDelay <= 0) fail("agent_health_timeout");
    sleep(retryDelay);
  }
}

async function loadManager(filePath, managerOverride) {
  if (managerOverride) return managerOverride;
  return import(`${pathToFileURL(filePath).href}?setup=${Date.now()}`);
}

function validateInstallInputs(options) {
  assertPlainFile(options.agent, "agent", true);
  assertPlainFile(options.nextClient, "nextClient", true);
  assertPlainFile(options.codexClient, "codexClient", true);
  assertPlainFile(options.claudeClient, "claudeClient", true);
  assertPlainFile(options.hookBridge, "hookBridge");
  assertPlainFile(options.hookManager, "hookManager");
}

export async function install(options, context = {}) {
  const platform = context.platform ?? process.platform;
  const homeDirectory = context.homeDirectory ?? homedir();
  if (platform === "win32") fail("unsupported_platform");
  if (platform !== "darwin" && platform !== "linux") fail("unsupported_platform");
  const resolved = resolveSourceOptions(options, platform);
  const plan = createResolvedPlan(resolved, context, platform, homeDirectory);
  if (!options.apply) return plan;
  validateInstallInputs(resolved);
  const lock = acquireSetupLock(homeDirectory, context);
  try {
    return await installLocked(resolved, context, plan, homeDirectory);
  } finally {
    releaseSetupLock(lock);
  }
}

async function installLocked(options, context, plan, homeDirectory) {
  const priorManifest = preflightOwnedTargets(plan, options);
  const runner = context.runner ?? runBoundedCommand;
  const manager = await loadManager(options.hookManager, context.manager);
  for (const operation of ["installHook", "hookStatus", "hookSettingsPath", "hookManifestPath"]) {
    if (typeof manager[operation] !== "function") fail("invalid_hook_manager");
  }
  const priorService = existsSync(plan.paths.servicePath);
  const targetSnapshots = new Map(
    [...Object.values(plan.files), plan.paths.servicePath].map((filePath) => [filePath, snapshotFile(filePath)]),
  );
  const expectedTargetState = new Map(targetSnapshots);
  const touchedTargetPaths = new Set();
  const runtimePaths = [
    plan.files.agent,
    plan.files.nextClient,
    plan.files.codexClient,
    plan.files.claudeClient,
    plan.files.hookBridge,
    plan.files.hookManager,
  ];
  const hookPaths = Object.fromEntries(
    ["codex", "claude"].map((provider) => [provider, manager.hookSettingsPath(provider, homeDirectory)]),
  );
  const hookManifestPath = manager.hookManifestPath(homeDirectory);
  const hookSnapshots = new Map(
    [...Object.values(hookPaths), hookManifestPath].map((filePath) => [filePath, snapshotFile(filePath)]),
  );
  const expectedHookState = new Map(hookSnapshots);
  const touchedHookPaths = new Set();
  const rollback = {
    attempted: false,
    service_restored: false,
    hook_configs_restored: false,
    install_files_restored: false,
    data_retained: true,
    credentials_retained: true,
  };
  let hookResults;
  let hookStatuses;
  const priorServiceWasRunning = priorService
    ? stopOwnedService(runner, plan.platform, plan.paths, context)
    : false;
  try {
    mkdirPrivate(plan.paths.installRoot);
    mkdirPrivate(plan.paths.dataDirectory);
    if (plan.paths.logDirectory) mkdirPrivate(plan.paths.logDirectory);
    if (typeof context._beforeRuntimeCopy === "function") context._beforeRuntimeCopy();
    if (
      plan.platform === "darwin"
      && priorManifest
      && !priorManifest.runtime_artifacts.every(artifactMatches)
    ) {
      fail("source_rebuild_handoff_required");
    }
    const preparedHash = (key) => (
      plan.platform === "darwin" ? plan.prepared_source_artifacts?.[key]?.sha256 ?? null : null
    );
    copyPrivate(
      options.agent,
      plan.files.agent,
      0o700,
      preparedHash("agent"),
      "prepared_source_artifact_changed",
    );
    touchedTargetPaths.add(plan.files.agent);
    expectedTargetState.set(plan.files.agent, snapshotFile(plan.files.agent));
    copyPrivate(
      options.nextClient,
      plan.files.nextClient,
      0o700,
      preparedHash("nextClient"),
      "prepared_source_artifact_changed",
    );
    touchedTargetPaths.add(plan.files.nextClient);
    expectedTargetState.set(plan.files.nextClient, snapshotFile(plan.files.nextClient));
    copyPrivate(
      options.codexClient,
      plan.files.codexClient,
      0o700,
      preparedHash("codexClient"),
      "prepared_source_artifact_changed",
    );
    touchedTargetPaths.add(plan.files.codexClient);
    expectedTargetState.set(plan.files.codexClient, snapshotFile(plan.files.codexClient));
    copyPrivate(
      options.claudeClient,
      plan.files.claudeClient,
      0o700,
      preparedHash("claudeClient"),
      "prepared_source_artifact_changed",
    );
    touchedTargetPaths.add(plan.files.claudeClient);
    expectedTargetState.set(plan.files.claudeClient, snapshotFile(plan.files.claudeClient));
    copyPrivate(options.hookBridge, plan.files.hookBridge, 0o600);
    touchedTargetPaths.add(plan.files.hookBridge);
    expectedTargetState.set(plan.files.hookBridge, snapshotFile(plan.files.hookBridge));
    copyPrivate(options.hookManager, plan.files.hookManager, 0o600);
    touchedTargetPaths.add(plan.files.hookManager);
    expectedTargetState.set(plan.files.hookManager, snapshotFile(plan.files.hookManager));

    const serviceContents = plan.platform === "darwin"
      ? launchdPlist(plan)
      : systemdUnit(plan);
    if (priorService) {
      if (!canonicalServicePresent(plan)) fail("concurrent_service_change");
    } else {
      atomicWrite(plan.paths.servicePath, serviceContents, 0o600);
      touchedTargetPaths.add(plan.paths.servicePath);
      expectedTargetState.set(plan.paths.servicePath, snapshotFile(plan.paths.servicePath));
    }
    if (typeof context._beforeInstallManifest === "function") context._beforeInstallManifest();
    if (!snapshotsMatchPaths(runtimePaths, expectedTargetState) || !canonicalServicePresent(plan)) {
      fail("concurrent_runtime_change");
    }
    // Commit the exact runtime/service ownership record before source-client
    // enrollment. A process crash can therefore never leave successful grants
    // with no recoverable description of the binaries that requested them.
    const manifestContents = `${JSON.stringify(installManifest(plan), null, 2)}\n`;
    atomicWrite(plan.files.manifest, manifestContents, 0o600);
    touchedTargetPaths.add(plan.files.manifest);
    expectedTargetState.set(plan.files.manifest, snapshotFile(plan.files.manifest));
    if (
      !snapshotsMatchPaths(runtimePaths, expectedTargetState)
      || !canonicalServicePresent(plan)
      || !snapshotsEqual(snapshotFile(plan.files.manifest), expectedTargetState.get(plan.files.manifest))
    ) {
      fail("concurrent_runtime_change");
    }

    // Persistent credentials stay inside Keychain/Secret Service. The native
    // agent provisions core state, enables the dedicated desktop role, and then
    // prepares three fixed source roles. On macOS it directly enrolls the
    // sibling clients without exposing material or client-controlled paths to
    // Node. Output is discarded so installation logs never become a credential
    // side channel. All three operations are bounded before service activation.
    runChecked(
      runner,
      plan.files.agent,
      ["credentials", "provision", "--apply"],
      "credential_provision_failed",
      CREDENTIAL_TIMEOUT_MS,
    );
    runChecked(
      runner,
      plan.files.agent,
      ["credentials", "enable", "desktop", "--apply"],
      "desktop_credential_enable_failed",
      CREDENTIAL_TIMEOUT_MS,
    );
    runChecked(
      runner,
      plan.files.agent,
      ["credentials", "enroll-source-clients", "--apply"],
      "source_roles_ready_failed",
      CREDENTIAL_TIMEOUT_MS,
    );

    hookResults = [];
    for (const provider of ["codex", "claude"]) {
      const result = manager.installHook({
        provider,
        homeDirectory,
        clientPath: provider === "codex" ? plan.files.codexClient : plan.files.claudeClient,
        bridgePath: plan.files.hookBridge,
        nodePath: context.nodePath ?? process.execPath,
        platform: plan.platform,
      });
      hookResults.push(result);
      if (result.changed) {
        touchedHookPaths.add(hookPaths[provider]);
        touchedHookPaths.add(hookManifestPath);
        expectedHookState.set(hookPaths[provider], snapshotFile(hookPaths[provider]));
        expectedHookState.set(hookManifestPath, snapshotFile(hookManifestPath));
      }
    }

    if (typeof context._beforeServiceStart === "function") context._beforeServiceStart();
    if (!snapshotsMatchPaths(runtimePaths, expectedTargetState) || !canonicalServicePresent(plan)) {
      fail("concurrent_runtime_change");
    }
    startService(runner, plan.platform, plan.paths, context);
    verifyService(runner, plan.platform, plan.paths, plan.files, context);
    hookStatuses = ["codex", "claude"].map((provider) => manager.hookStatus({
      provider,
      homeDirectory,
      platform: plan.platform,
    }));

    if (!snapshotsMatchPaths(runtimePaths, expectedTargetState) || !canonicalServicePresent(plan)) {
      fail("concurrent_runtime_change");
    }
    if (
      !snapshotsMatchPaths(runtimePaths, expectedTargetState)
      || !canonicalServicePresent(plan)
      || !snapshotsEqual(snapshotFile(plan.files.manifest), expectedTargetState.get(plan.files.manifest))
    ) {
      fail("concurrent_runtime_change");
    }
  } catch (error) {
    rollback.attempted = true;
    let serviceStoppedForRollback = true;
    try {
      if (existsSync(plan.paths.servicePath)) {
        if (!serviceIsOwned(plan, readFileSync(plan.paths.servicePath, "utf8"))) {
          serviceStoppedForRollback = false;
        } else {
          stopOwnedService(runner, plan.platform, plan.paths, context);
        }
      }
    } catch {
      serviceStoppedForRollback = false;
    }
    try {
      const unchangedSinceInstall = [...hookSnapshots.keys()].every((filePath) => (
        snapshotsEqual(snapshotFile(filePath), expectedHookState.get(filePath))
      ));
      if (unchangedSinceInstall) {
        for (const filePath of touchedHookPaths) restoreFile(filePath, hookSnapshots.get(filePath));
        for (const filePath of Object.values(hookPaths)) removeEmpty(dirname(filePath));
        removeEmpty(dirname(hookManifestPath));
        rollback.hook_configs_restored = true;
      }
    } catch {
      // The receipt remains false and makes the partial state explicit.
    }
    try {
      let everyWriteRestored = serviceStoppedForRollback;
      if (serviceStoppedForRollback) {
        for (const filePath of touchedTargetPaths) {
          if (snapshotsEqual(snapshotFile(filePath), expectedTargetState.get(filePath))) {
            restoreFile(filePath, targetSnapshots.get(filePath));
          } else {
            everyWriteRestored = false;
          }
        }
        removeEmpty(join(plan.paths.installRoot, "bin"));
        removeEmpty(join(plan.paths.installRoot, "lib"));
        removeEmpty(plan.paths.installRoot);
      }
      rollback.install_files_restored = everyWriteRestored;
    } catch {
      // The receipt remains false and makes the partial state explicit.
    }
    const priorRuntimeIntact = [...targetSnapshots].every(([filePath, snapshot]) => {
      if (snapshot === null) return true;
      try {
        return snapshotsEqual(snapshotFile(filePath), snapshot);
      } catch {
        return false;
      }
    });
    const serviceStillCanonical = canonicalServicePresent(plan);
    if (
      priorServiceWasRunning
      && serviceStoppedForRollback
      && priorRuntimeIntact
      && serviceStillCanonical
    ) {
      try {
        startService(runner, plan.platform, plan.paths, context);
        verifyService(runner, plan.platform, plan.paths, plan.files, context);
        rollback.service_restored = true;
      } catch {
        // The receipt remains false and makes the partial state explicit.
      }
    } else {
      rollback.service_restored = !priorServiceWasRunning;
    }
    const code = error instanceof LocalSetupError ? error.code : "install_failed";
    throw new LocalSetupError(code, rollback);
  }
  return {
    ...plan,
    mode: "applied",
    hookResults,
    hookStatuses,
    serviceHealth: "running",
  };
}

export async function status(options = {}, context = {}) {
  const platform = context.platform ?? process.platform;
  if (platform === "win32") {
    return { schema_version: INSTALL_SCHEMA, action: "status", platform, state: "unsupported", mutated: false };
  }
  const homeDirectory = context.homeDirectory ?? homedir();
  const paths = pathsFor({ platform, homeDirectory, env: context.env ?? process.env });
  const files = installedFiles(paths);
  let manifest = null;
  let manifestError = null;
  try {
    if (existsSync(paths.installRoot)) assertSafeDirectory(paths.installRoot, "install_root");
    manifest = readManifest(files, paths, platform);
  } catch (error) {
    manifestError = error instanceof Error ? error.message : "install_manifest_invalid";
  }
  let hooks = [];
  const managerPath = options.hookManager || files.hookManager;
  if (context.manager || options.hookManager || (manifest && existsSync(managerPath))) {
    if (!context.manager) assertPlainFile(managerPath, "hookManager");
    const manager = await loadManager(managerPath, context.manager);
    hooks = ["codex", "claude"].map((provider) => manager.hookStatus({ provider, homeDirectory, platform }));
  }
  const runner = context.runner ?? runBoundedCommand;
  let serviceState = "not-installed";
  let agentHealth = "not-checked";
  let desktopCredential = "not-checked";
  const binaryStatus = Object.fromEntries(
    ["agent", "nextClient", "codexClient", "claudeClient"].map((name) => {
      if (!manifest || !existsSync(files[name])) return [name, false];
      const metadata = lstatSync(files[name]);
      return [name, !metadata.isSymbolicLink() && metadata.isFile() && (metadata.mode & 0o111) !== 0];
    }),
  );
  const installFilesComplete = Boolean(manifest) && manifest.runtime_artifacts.every(artifactMatches);
  if (installFilesComplete && binaryStatus.agent) {
    desktopCredential = desktopCredentialState(runner(files.agent, ["credentials", "status"], {
      timeoutMs: CREDENTIAL_TIMEOUT_MS,
    }));
  }
  if (existsSync(paths.servicePath)) {
    const servicePlan = { platform, paths, files };
    const metadata = lstatSync(paths.servicePath);
    if (metadata.isSymbolicLink() || !metadata.isFile() || !serviceIsOwned(servicePlan, readFileSync(paths.servicePath, "utf8"))) {
      serviceState = "unmanaged";
    } else {
      const result = queryService(runner, platform, context);
      serviceState = result?.status === 0 ? "running" : "installed-not-running";
      if (serviceState === "running" && installFilesComplete && binaryStatus.nextClient) {
        const health = runner(files.nextClient, ["agent-health"], { timeoutMs: HEALTH_TIMEOUT_MS });
        agentHealth = health?.status === 0 && !health?.error ? "ready" : "unavailable";
        if (agentHealth !== "ready") serviceState = "unhealthy";
      }
    }
  }
  return {
    schema_version: INSTALL_SCHEMA,
    action: "status",
    platform,
    state: manifestError
      ? "invalid-install"
      : manifest
        ? installFilesComplete ? "installed" : "incomplete-install"
        : "not-installed",
    manifest: manifestError ? { valid: false, error: manifestError } : { valid: Boolean(manifest) },
    service: serviceState,
    agentHealth,
    credentials: {
      desktop: desktopCredential,
      retainedOnUninstall: true,
    },
    hooks,
    binaries: binaryStatus,
    database: existsSync(paths.databasePath) ? "present" : "not-created",
    paths,
  };
}

export async function uninstall(options = {}, context = {}) {
  const platform = context.platform ?? process.platform;
  if (platform === "win32") fail("unsupported_platform");
  const homeDirectory = context.homeDirectory ?? homedir();
  const paths = pathsFor({ platform, homeDirectory, env: context.env ?? process.env });
  const files = installedFiles(paths);
  if (!options.apply) return uninstallLocked(options, context, platform, homeDirectory, paths, files);
  const lock = acquireSetupLock(homeDirectory, context);
  try {
    return await uninstallLocked(options, context, platform, homeDirectory, paths, files);
  } finally {
    releaseSetupLock(lock);
  }
}

async function uninstallLocked(options, context, platform, homeDirectory, paths, files) {
  if (existsSync(paths.installRoot)) assertSafeDirectory(paths.installRoot, "install_root");
  const manifest = readManifest(files, paths, platform);
  const plan = {
    schema_version: INSTALL_SCHEMA,
    action: "uninstall",
    mode: options.apply ? "apply" : "plan",
    platform,
    remove: [paths.servicePath, ...manifest?.installed_files ?? [], files.manifest],
    retain: [paths.dataDirectory, "os_credentials"],
  };
  if (!options.apply) return plan;
  if (!manifest) fail("install_manifest_missing");
  if (!manifest.runtime_artifacts.every(artifactMatches)) fail("install_runtime_changed");
  for (const filePath of manifest.installed_files) {
    if (!existsSync(filePath)) continue;
    const metadata = lstatSync(filePath);
    if (metadata.isSymbolicLink() || !metadata.isFile()) fail("install_target_unsafe");
  }
  const managerPath = options.hookManager || files.hookManager;
  if (!context.manager) assertPlainFile(managerPath, "hookManager");
  const manager = await loadManager(managerPath, context.manager);
  for (const operation of ["uninstallHook", "hookStatus", "hookSettingsPath", "hookManifestPath"]) {
    if (typeof manager[operation] !== "function") fail("invalid_hook_manager");
  }
  const runner = context.runner ?? runBoundedCommand;
  if (!existsSync(paths.servicePath)) fail("service_file_missing");
  const servicePlan = { platform, paths, files };
  const serviceMetadata = lstatSync(paths.servicePath);
  if (
    serviceMetadata.isSymbolicLink()
    || !serviceMetadata.isFile()
    || !serviceIsOwned(servicePlan, readFileSync(paths.servicePath, "utf8"))
  ) {
    fail("service_file_unmanaged");
  }
  const hookStatuses = ["codex", "claude"].map((provider) => manager.hookStatus({
    provider,
    homeDirectory,
    platform,
  }));
  if (!hookStatuses.every((hook) => hook.configured === true && hook.filesValid === true)) {
    fail("hooks_not_ready_for_uninstall");
  }
  const hookPaths = Object.fromEntries(
    ["codex", "claude"].map((provider) => [provider, manager.hookSettingsPath(provider, homeDirectory)]),
  );
  const hookManifestPath = manager.hookManifestPath(homeDirectory);
  const hookSnapshots = new Map(
    [...Object.values(hookPaths), hookManifestPath].map((filePath) => [filePath, snapshotFile(filePath)]),
  );
  const runtimeSnapshots = new Map(
    [...manifest.installed_files, files.manifest, paths.servicePath].map((filePath) => [filePath, snapshotFile(filePath)]),
  );
  const expectedHookState = new Map(hookSnapshots);
  const touchedHookPaths = new Set();
  const serviceWasRunning = stopOwnedService(runner, platform, paths, context);
  const hookResults = [];
  const stagedRuntime = [];
  let quarantineCleanupPending = 0;
  try {
    for (const provider of ["codex", "claude"]) {
      const result = manager.uninstallHook({ provider, homeDirectory });
      if (!result.changed || result.removed !== 1) fail("hook_uninstall_incomplete");
      hookResults.push(result);
      touchedHookPaths.add(hookPaths[provider]);
      touchedHookPaths.add(hookManifestPath);
      expectedHookState.set(hookPaths[provider], snapshotFile(hookPaths[provider]));
      expectedHookState.set(hookManifestPath, snapshotFile(hookManifestPath));
    }

    if (!serviceIsOwned(servicePlan, readFileSync(paths.servicePath, "utf8"))) {
      fail("concurrent_service_change");
    }
    if (platform === "linux") {
      runChecked(runner, "systemctl", ["--user", "disable", LINUX_SERVICE], "service_disable_failed");
    }
    if (!serviceIsOwned(servicePlan, readFileSync(paths.servicePath, "utf8"))) {
      fail("concurrent_service_change");
    }
    const runtimeUnchanged = [...runtimeSnapshots].every(([filePath, snapshot]) => {
      try {
        return snapshotsEqual(snapshotFile(filePath), snapshot);
      } catch {
        return false;
      }
    });
    if (!runtimeUnchanged) fail("concurrent_runtime_change");

    const removalOrder = [paths.servicePath, ...manifest.installed_files, files.manifest];
    for (const [index, filePath] of removalOrder.entries()) {
      const snapshot = runtimeSnapshots.get(filePath);
      if (snapshot === null) continue;
      if (!snapshotsEqual(snapshotFile(filePath), snapshot)) fail("concurrent_runtime_change");
      const quarantine = quarantinePath(filePath, index);
      renameSync(filePath, quarantine);
      stagedRuntime.push({ original: filePath, quarantine });
      if (typeof context._afterRuntimeStage === "function") {
        context._afterRuntimeStage({ index, original: filePath, quarantine });
      }
    }

    if (stagedRuntime.some((entry) => existsSync(entry.original))) {
      fail("runtime_original_recreated");
    }

    // Original names are now atomically absent as one committed uninstall.
    // Cleanup is best-effort: a residue is safer than an irreversible partial
    // rollback after one quarantine has already been deleted.
    for (const entry of stagedRuntime) {
      try {
        rmSync(entry.quarantine, { force: true });
      } catch {
        quarantineCleanupPending += 1;
      }
    }
    for (const directory of [join(paths.installRoot, "bin"), join(paths.installRoot, "lib"), paths.installRoot]) {
      try {
        removeEmpty(directory);
      } catch {
        // Empty-directory cleanup is not part of the committed file removal.
      }
    }
    if (platform === "linux") {
      runner("systemctl", ["--user", "daemon-reload"], { timeoutMs: COMMAND_TIMEOUT_MS });
    }
  } catch (error) {
    const rollback = {
      attempted: true,
      hook_configs_restored: false,
      service_restored: false,
      runtime_restored: false,
      runtime_retained: false,
      recovery_quarantines_retained: 0,
      manual_recovery_required: false,
      data_retained: true,
      credentials_retained: true,
    };
    try {
      const unchangedSinceUninstall = [...hookSnapshots.keys()].every((filePath) => (
        snapshotsEqual(snapshotFile(filePath), expectedHookState.get(filePath))
      ));
      if (unchangedSinceUninstall) {
        for (const filePath of touchedHookPaths) restoreFile(filePath, hookSnapshots.get(filePath));
        rollback.hook_configs_restored = true;
      }
    } catch {
      // The explicit receipt remains false.
    }
    const stagedRestored = restoreStagedFiles(stagedRuntime);
    const runtimeRestored = stagedRestored && [...runtimeSnapshots].every(([filePath, snapshot]) => {
      try {
        return snapshotsEqual(snapshotFile(filePath), snapshot);
      } catch {
        return false;
      }
    });
    rollback.runtime_restored = runtimeRestored;
    rollback.runtime_retained = runtimeRestored;
    rollback.recovery_quarantines_retained = stagedRuntime.filter((entry) => existsSync(entry.quarantine)).length;
    rollback.manual_recovery_required = rollback.recovery_quarantines_retained > 0;
    const runtimeIntact = [...runtimeSnapshots].every(([filePath, snapshot]) => {
      try {
        return snapshotsEqual(snapshotFile(filePath), snapshot);
      } catch {
        return false;
      }
    });
    const serviceStillCanonical = canonicalServicePresent(servicePlan);
    if (serviceWasRunning && runtimeIntact && serviceStillCanonical) {
      try {
        startService(runner, platform, paths, context);
        verifyService(runner, platform, paths, files, context);
        rollback.service_restored = true;
      } catch {
        // The explicit receipt remains false.
      }
    } else {
      rollback.service_restored = !serviceWasRunning;
    }
    const code = error instanceof LocalSetupError ? error.code : "uninstall_failed";
    throw new LocalSetupError(code, rollback);
  }
  return {
    ...plan,
    mode: "applied",
    hookResults,
    retainedData: existsSync(paths.dataDirectory),
    retainedCredentials: true,
    quarantineCleanupPending,
    manifestRemoved: !existsSync(files.manifest),
  };
}

export function parseArguments(argv) {
  const options = { action: "plan", apply: false };
  const names = new Map([
    ["--agent", "agent"],
    ["--next-client", "nextClient"],
    ["--codex-client", "codexClient"],
    ["--claude-client", "claudeClient"],
    ["--hook-bridge", "hookBridge"],
    ["--hook-manager", "hookManager"],
    ["--prepared-set", "preparedSet"],
  ]);
  let index = 0;
  if (argv[0] && !argv[0].startsWith("--")) {
    options.action = argv[0];
    index = 1;
  }
  if (!new Set(["plan", "install", "status", "uninstall"]).has(options.action)) fail("invalid_action");
  for (; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply") {
      if (options.apply) fail("duplicate_argument");
      options.apply = true;
      continue;
    }
    const name = names.get(argument);
    const value = argv[index + 1];
    if (!name || !value || value.startsWith("--") || options[name]) fail("invalid_arguments");
    options[name] = value;
    index += 1;
  }
  if (options.action === "install" && !options.apply) fail("install_requires_apply");
  if ((options.action === "status" || options.action === "plan") && options.apply) fail("apply_not_allowed");
  if (
    (options.action === "status" || options.action === "uninstall")
    && (INPUT_KEYS.some((name) => name !== "hookManager" && options[name]) || options.preparedSet)
  ) {
    fail("invalid_arguments");
  }
  return options;
}

export async function runCli(argv, context = {}) {
  const options = parseArguments(argv);
  if (options.action === "status") return status(options, context);
  if (options.action === "uninstall") return uninstall(options, context);
  return install(options, context);
}
