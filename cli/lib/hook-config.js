import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, win32 } from "node:path";

export const HOOK_OWNER = "dev.measurably.hook-v1";
export const SUPPORTED_HOOK_PROVIDERS = Object.freeze(["codex", "claude"]);
export const INSTALL_MANIFEST_SCHEMA = "hook-installations.1";

const PROVIDERS = Object.freeze({
  codex: { directory: ".codex", file: "hooks.json", client: "measurably-codex-hook-client" },
  claude: { directory: ".claude", file: "settings.json", client: "measurably-claude-hook-client" },
});
const LOCK_ATTEMPTS = 40;
const LOCK_RETRY_MS = 25;

function providerDefinition(provider) {
  const definition = PROVIDERS[provider];
  if (!definition) throw new Error("unsupported_provider");
  return definition;
}

export function hookSettingsPath(provider, homeDirectory) {
  const definition = providerDefinition(provider);
  return join(homeDirectory, definition.directory, definition.file);
}

export function hookManifestPath(homeDirectory) {
  return join(homeDirectory, ".measurably", "hook-installations.json");
}

function ensureSafeDirectory(directory) {
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const details = lstatSync(directory);
  if (details.isSymbolicLink()) throw new Error("config_parent_symlink_refused");
  if (!details.isDirectory()) throw new Error("config_parent_not_directory");
}

function readPlainFile(filePath) {
  if (!existsSync(filePath)) return { raw: null, mode: 0o600 };
  const details = lstatSync(filePath);
  if (details.isSymbolicLink()) throw new Error("config_symlink_refused");
  if (!details.isFile()) throw new Error("config_not_file");
  const descriptor = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if (!fstatSync(descriptor).isFile()) throw new Error("config_not_file");
    return { raw: readFileSync(descriptor), mode: details.mode & 0o777 };
  } finally {
    closeSync(descriptor);
  }
}

function parseObject(raw, invalidCode) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(invalidCode); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(invalidCode);
  return parsed;
}

function loadSettings(filePath) {
  const loaded = readPlainFile(filePath);
  if (loaded.raw === null) return { settings: {}, ...loaded };
  const settings = parseObject(loaded.raw.toString("utf8"), "invalid_json");
  if (settings.hooks !== undefined && (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks))) {
    throw new Error("invalid_hooks_shape");
  }
  if (settings.hooks?.UserPromptSubmit !== undefined && !Array.isArray(settings.hooks.UserPromptSubmit)) {
    throw new Error("invalid_user_prompt_submit_shape");
  }
  return { settings, ...loaded };
}

function loadManifest(filePath) {
  const loaded = readPlainFile(filePath);
  if (loaded.raw === null) {
    return { manifest: { schema_version: INSTALL_MANIFEST_SCHEMA, installations: {} }, ...loaded };
  }
  const manifest = parseObject(loaded.raw.toString("utf8"), "invalid_manifest");
  if (manifest.schema_version !== INSTALL_MANIFEST_SCHEMA ||
      !manifest.installations || typeof manifest.installations !== "object" || Array.isArray(manifest.installations)) {
    throw new Error("invalid_manifest");
  }
  return { manifest, ...loaded };
}

function shellQuotePosix(value) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function buildHookHandler({ provider, nodePath, bridgePath, clientPath, platform = process.platform }) {
  providerDefinition(provider);
  for (const candidate of [nodePath, bridgePath, clientPath]) {
    const absolute = platform === "win32" ? win32.isAbsolute(candidate) : isAbsolute(candidate);
    if (!absolute) throw new Error("absolute_executable_paths_required");
  }
  const args = [bridgePath, `--provider=${provider}`, `--client=${clientPath}`, `--managed-by=${HOOK_OWNER}`];
  if (provider === "claude") {
    // Claude's documented exec form bypasses PowerShell and Git Bash entirely.
    return { type: "command", command: nodePath, args, timeout: 2 };
  }
  if (platform === "win32") {
    // Codex currently documents only shell-form command/commandWindows.
    throw new Error("windows_codex_hook_unsupported");
  }
  return {
    type: "command",
    command: [shellQuotePosix(nodePath), ...args.map(shellQuotePosix)].join(" "),
    timeout: 2,
  };
}

function handlerJson(handler) {
  return JSON.stringify(handler);
}

function hasOwnerMarker(handler, provider) {
  if (!handler || typeof handler !== "object" || handler.type !== "command") return false;
  const values = [handler.command, ...(Array.isArray(handler.args) ? handler.args : [])];
  return (values.includes(`--managed-by=${HOOK_OWNER}`) && values.includes(`--provider=${provider}`)) ||
    (typeof handler.command === "string" && handler.command.includes(`--managed-by=${HOOK_OWNER}`) &&
      handler.command.includes(`--provider=${provider}`));
}

function visitPromptHandlers(settings, callback) {
  const groups = settings.hooks?.UserPromptSubmit;
  if (!Array.isArray(groups)) return;
  groups.forEach((group, groupIndex) => {
    if (!group || typeof group !== "object" || !Array.isArray(group.hooks)) return;
    group.hooks.forEach((handler, handlerIndex) => callback(handler, groupIndex, handlerIndex));
  });
}

function matchingHandlers(settings, expectedJson) {
  const matches = [];
  visitPromptHandlers(settings, (handler, groupIndex, handlerIndex) => {
    if (handlerJson(handler) === expectedJson) matches.push({ handler, groupIndex, handlerIndex });
  });
  return matches;
}

function ownerMarkedHandlers(settings, provider) {
  const matches = [];
  visitPromptHandlers(settings, (handler, groupIndex, handlerIndex) => {
    if (hasOwnerMarker(handler, provider)) matches.push({ handler, groupIndex, handlerIndex });
  });
  return matches;
}

function handlerCommands(settings) {
  const commands = [];
  visitPromptHandlers(settings, (handler) => {
    if (!handler || typeof handler !== "object") return;
    if (typeof handler.command === "string") commands.push(handler.command);
    if (Array.isArray(handler.args)) commands.push(...handler.args.filter((value) => typeof value === "string"));
  });
  return commands;
}

export function detectCmux(settings) {
  return handlerCommands(settings).some((value) => /(^|[\\/'"\s])cmux(?:\.exe)?(["'\s]|$)|\.cmuxterm[\\/]/i.test(value));
}

function bufferEquals(first, second) {
  if (first === null || second === null) return first === second;
  return first.equals(second);
}

function currentRaw(filePath) {
  return readPlainFile(filePath).raw;
}

function syncDirectory(directory) {
  let descriptor;
  try {
    descriptor = openSync(directory, constants.O_RDONLY);
    fsyncSync(descriptor);
  } catch (error) {
    if (process.platform !== "win32") throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function writeExclusiveBackup(filePath, raw, now) {
  const timestamp = new Date(now()).toISOString().replaceAll(/[:.]/g, "-");
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const suffix = attempt === 0 ? "" : `-${attempt}`;
    const backupPath = `${filePath}.measurably-backup-${timestamp}${suffix}`;
    try {
      const descriptor = openSync(backupPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      try {
        writeFileSync(descriptor, raw);
        fsyncSync(descriptor);
      } finally { closeSync(descriptor); }
      syncDirectory(dirname(filePath));
      return backupPath;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  throw new Error("backup_name_exhausted");
}

function atomicWriteBytes(filePath, bytes, mode, expectedRaw) {
  const directory = dirname(filePath);
  ensureSafeDirectory(directory);
  if (!bufferEquals(currentRaw(filePath), expectedRaw)) throw new Error("concurrent_config_change");
  const temporaryPath = join(directory, `.${filePath.split(/[\\/]/).at(-1)}.measurably-${process.pid}-${Date.now()}.tmp`);
  let descriptor;
  try {
    descriptor = openSync(temporaryPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW || 0), mode);
    writeFileSync(descriptor, bytes);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    ensureSafeDirectory(directory);
    if (!bufferEquals(currentRaw(filePath), expectedRaw)) throw new Error("concurrent_config_change");
    renameSync(temporaryPath, filePath);
    syncDirectory(directory);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
  }
}

function encodedJson(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function rollbackPairFile(filePath, beforeRaw, afterRaw, mode, committed) {
  let current;
  try {
    current = currentRaw(filePath);
  } catch {
    return !committed;
  }
  if (bufferEquals(current, beforeRaw)) return true;
  if (!bufferEquals(current, afterRaw)) return !committed;
  if (beforeRaw === null) {
    unlinkSync(filePath);
    syncDirectory(dirname(filePath));
  } else {
    atomicWriteBytes(filePath, beforeRaw, mode, afterRaw);
  }
  return true;
}

function commitJsonPair(first, second, betweenCommits) {
  const firstAfter = encodedJson(first.value);
  const secondAfter = encodedJson(second.value);
  let firstCommitted = false;
  let secondCommitted = false;
  try {
    atomicWriteBytes(first.filePath, firstAfter, first.mode, first.beforeRaw);
    firstCommitted = true;
    if (betweenCommits) betweenCommits();
    atomicWriteBytes(second.filePath, secondAfter, second.mode, second.beforeRaw);
    secondCommitted = true;
  } catch (error) {
    const firstRestored = rollbackPairFile(
      first.filePath,
      first.beforeRaw,
      firstAfter,
      first.beforeMode ?? first.mode,
      firstCommitted,
    );
    const secondRestored = rollbackPairFile(
      second.filePath,
      second.beforeRaw,
      secondAfter,
      second.beforeMode ?? second.mode,
      secondCommitted,
    );
    if (!firstRestored || !secondRestored) throw new Error("transaction_rollback_conflict");
    throw error;
  }
}

function acquireLock(targetPath) {
  ensureSafeDirectory(dirname(targetPath));
  const lockPath = `${targetPath}.measurably.lock`;
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
    try {
      const descriptor = openSync(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW || 0), 0o600);
      writeFileSync(descriptor, `${process.pid}\n`, "utf8");
      fsyncSync(descriptor);
      closeSync(descriptor);
      return lockPath;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (attempt + 1 === LOCK_ATTEMPTS) throw new Error("config_locked");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_RETRY_MS);
    }
  }
  throw new Error("config_locked");
}

function withLocks(targetPaths, callback) {
  const locks = [];
  try {
    for (const target of [...new Set(targetPaths)].sort()) locks.push(acquireLock(target));
    return callback();
  } finally {
    for (const lock of locks.reverse()) {
      try {
        unlinkSync(lock);
        syncDirectory(dirname(lock));
      } catch {
        // Preserve the primary mutation result if cleanup itself fails.
      }
    }
  }
}

function validateExecutable(filePath, platform) {
  if (!isAbsolute(filePath)) throw new Error("client_path_must_be_absolute");
  if (!existsSync(filePath) || lstatSync(filePath).isSymbolicLink() || !statSync(filePath).isFile()) {
    throw new Error("client_not_found");
  }
  if (platform !== "win32") {
    try { accessSync(filePath, constants.X_OK); } catch { throw new Error("client_not_executable"); }
  }
}

function validateReadableFile(filePath) {
  if (!isAbsolute(filePath)) throw new Error("bridge_path_must_be_absolute");
  if (!existsSync(filePath) || lstatSync(filePath).isSymbolicLink() || !statSync(filePath).isFile()) {
    throw new Error("bridge_not_found");
  }
  accessSync(filePath, constants.R_OK);
}

export function resolveHookClient(provider, { env = process.env, platform = process.platform } = {}) {
  const name = providerDefinition(provider).client;
  const extensions = platform === "win32" ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";") : [""];
  for (const directory of (env.PATH || "").split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      for (const suffix of new Set([extension, extension.toLowerCase()])) {
        const candidate = join(directory, `${name}${suffix}`);
        if (existsSync(candidate) && !lstatSync(candidate).isSymbolicLink() && statSync(candidate).isFile()) return candidate;
      }
    }
  }
  return null;
}

function installationRecord({ provider, filePath, handler, nodePath, bridgePath, clientPath, now }) {
  return {
    provider,
    settings_path: filePath,
    handler_json: handlerJson(handler),
    node_path: nodePath,
    bridge_path: bridgePath,
    client_path: clientPath,
    installed_at_ms: Math.max(1, Math.trunc(now())),
  };
}

export function installHook({ provider, homeDirectory, clientPath, bridgePath, nodePath = process.execPath,
  platform = process.platform, now = Date.now, _beforeConfigCommit, _beforeManifestCommit }) {
  validateExecutable(clientPath, platform);
  validateReadableFile(bridgePath);
  validateExecutable(nodePath, platform);
  const handler = buildHookHandler({ provider, nodePath, bridgePath, clientPath, platform });
  const filePath = hookSettingsPath(provider, homeDirectory);
  const manifestPath = hookManifestPath(homeDirectory);
  return withLocks([filePath, manifestPath], () => {
    const loaded = loadSettings(filePath);
    const manifestLoaded = loadManifest(manifestPath);
    const expected = handlerJson(handler);
    const exact = matchingHandlers(loaded.settings, expected);
    const record = manifestLoaded.manifest.installations[provider];
    if (exact.length === 1 && record?.handler_json === expected && record.settings_path === filePath) {
      return { changed: false, provider, filePath, backupPath: null, cmuxDetected: detectCmux(loaded.settings) };
    }
    if (exact.length > 0 || ownerMarkedHandlers(loaded.settings, provider).length > 0 || record) {
      throw new Error("stale_installation_requires_review");
    }
    const settings = structuredClone(loaded.settings);
    settings.hooks ??= {};
    settings.hooks.UserPromptSubmit ??= [];
    settings.hooks.UserPromptSubmit.push({ hooks: [handler] });
    const manifest = structuredClone(manifestLoaded.manifest);
    manifest.installations[provider] = installationRecord({ provider, filePath, handler, nodePath, bridgePath, clientPath, now });
    const backupPath = loaded.raw ? writeExclusiveBackup(filePath, loaded.raw, now) : null;
    if (_beforeConfigCommit) _beforeConfigCommit(filePath);
    commitJsonPair(
      { filePath, value: settings, mode: loaded.mode, beforeRaw: loaded.raw },
      {
        filePath: manifestPath,
        value: manifest,
        mode: 0o600,
        beforeMode: manifestLoaded.mode,
        beforeRaw: manifestLoaded.raw,
      },
      _beforeManifestCommit,
    );
    return { changed: true, provider, filePath, backupPath, cmuxDetected: detectCmux(loaded.settings) };
  });
}

export function uninstallHook({ provider, homeDirectory, now = Date.now, _beforeConfigCommit, _beforeManifestCommit }) {
  const filePath = hookSettingsPath(provider, homeDirectory);
  const manifestPath = hookManifestPath(homeDirectory);
  return withLocks([filePath, manifestPath], () => {
    const loaded = loadSettings(filePath);
    const manifestLoaded = loadManifest(manifestPath);
    const record = manifestLoaded.manifest.installations[provider];
    if (!record) {
      return { changed: false, provider, filePath, backupPath: null, removed: 0, cmuxDetected: detectCmux(loaded.settings) };
    }
    if (record.settings_path !== filePath || typeof record.handler_json !== "string") throw new Error("invalid_manifest_record");
    const exact = matchingHandlers(loaded.settings, record.handler_json);
    if (exact.length !== 1) throw new Error("stale_installation_requires_review");
    const settings = structuredClone(loaded.settings);
    let removed = 0;
    settings.hooks.UserPromptSubmit = settings.hooks.UserPromptSubmit.flatMap((group) => {
      if (!group || typeof group !== "object" || !Array.isArray(group.hooks)) return [group];
      const hooks = group.hooks.filter((handler) => {
        if (handlerJson(handler) !== record.handler_json) return true;
        removed += 1;
        return false;
      });
      return hooks.length === 0 ? [] : [{ ...group, hooks }];
    });
    if (removed !== 1) throw new Error("stale_installation_requires_review");
    const manifest = structuredClone(manifestLoaded.manifest);
    delete manifest.installations[provider];
    const backupPath = loaded.raw ? writeExclusiveBackup(filePath, loaded.raw, now) : null;
    if (_beforeConfigCommit) _beforeConfigCommit(filePath);
    commitJsonPair(
      { filePath, value: settings, mode: loaded.mode, beforeRaw: loaded.raw },
      {
        filePath: manifestPath,
        value: manifest,
        mode: 0o600,
        beforeMode: manifestLoaded.mode,
        beforeRaw: manifestLoaded.raw,
      },
      _beforeManifestCommit,
    );
    return { changed: true, provider, filePath, backupPath, removed, cmuxDetected: detectCmux(settings) };
  });
}

function recordFilesValid(record, platform) {
  try {
    validateExecutable(record.client_path, platform);
    validateReadableFile(record.bridge_path);
    validateExecutable(record.node_path, platform);
    return true;
  } catch { return false; }
}

export function hookStatus({ provider, homeDirectory, platform = process.platform }) {
  const filePath = hookSettingsPath(provider, homeDirectory);
  const manifestPath = hookManifestPath(homeDirectory);
  try {
    const loaded = loadSettings(filePath);
    const manifestLoaded = loadManifest(manifestPath);
    const record = manifestLoaded.manifest.installations[provider];
    const cmuxDetected = detectCmux(loaded.settings);
    if (!record) {
      return { provider, filePath, state: ownerMarkedHandlers(loaded.settings, provider).length ? "stale" : "not-configured",
        configured: false, filesValid: false, trustRequired: false, healthy: false,
        agentHealth: "not-checked", cmuxDetected };
    }
    const exact = typeof record.handler_json === "string" ? matchingHandlers(loaded.settings, record.handler_json) : [];
    const filesValid = record.settings_path === filePath && exact.length === 1 && recordFilesValid(record, platform);
    if (!filesValid) {
      return { provider, filePath, state: "stale", configured: false, filesValid: false,
        trustRequired: false, healthy: false, agentHealth: "not-checked", cmuxDetected };
    }
    const trustRequired = provider === "codex";
    return { provider, filePath, state: trustRequired ? "trust-required" : "configured",
      configured: true, filesValid: true, trustRequired, healthy: false,
      agentHealth: "not-checked", cmuxDetected };
  } catch (error) {
    return { provider, filePath, state: "invalid-config", configured: false, filesValid: false,
      trustRequired: false, healthy: false, agentHealth: "not-checked", cmuxDetected: false,
      error: error instanceof Error ? error.message : "unknown_error" };
  }
}
