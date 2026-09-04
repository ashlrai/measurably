import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join } from "node:path";
import { spawnSync } from "node:child_process";

export const PREPARED_SOURCE_SCHEMA = "measurably-macos-prepared-source.1";
const BUILD_TIMEOUT_MS = 20 * 60 * 1000;
const CLIENTS = Object.freeze([
  {
    key: "nextClient",
    binary: "measurably-next",
    shaEnv: "MEASURABLY_NEXT_SHA256",
    cdhashEnv: "MEASURABLY_NEXT_CDHASH",
  },
  {
    key: "codexClient",
    binary: "measurably-codex-hook-client",
    shaEnv: "MEASURABLY_CODEX_HOOK_SHA256",
    cdhashEnv: "MEASURABLY_CODEX_HOOK_CDHASH",
  },
  {
    key: "claudeClient",
    binary: "measurably-claude-hook-client",
    shaEnv: "MEASURABLY_CLAUDE_HOOK_SHA256",
    cdhashEnv: "MEASURABLY_CLAUDE_HOOK_CDHASH",
  },
]);

export class PreparedSourceError extends Error {
  constructor(code) {
    super(code);
    this.name = "PreparedSourceError";
    this.code = code;
  }
}

function fail(code) {
  throw new PreparedSourceError(code);
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function assertPlainAbsoluteFile(filePath, code, executable = false) {
  if (!isAbsolute(filePath) || !existsSync(filePath)) fail(code);
  const metadata = lstatSync(filePath);
  if (metadata.isSymbolicLink() || !metadata.isFile()) fail(code);
  if (executable && (metadata.mode & 0o111) === 0) fail(code);
}

function atomicPrivateJson(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  if (existsSync(filePath) && lstatSync(filePath).isSymbolicLink()) {
    fail("prepared_source_output_unsafe");
  }
  const temporary = `${filePath}.measurably-${process.pid}-${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, filePath);
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
  }
}

function realRunner(command, args, options) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: options.timeoutMs,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024,
  });
  return {
    status: result.status,
    error: result.error,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

function runChecked(runner, command, args, options, code) {
  const result = runner(command, args, options);
  if (result?.error || result?.status !== 0) fail(code);
  return result;
}

function inspectCdhash(runner, codesignPath, filePath, options) {
  const result = runChecked(
    runner,
    codesignPath,
    ["-d", "--verbose=4", filePath],
    options,
    "prepared_source_codesign_inspection_failed",
  );
  const output = `${result.stdout || ""}\n${result.stderr || ""}`;
  const matches = [...output.matchAll(/^CDHash=([a-fA-F0-9]{40})$/gmu)];
  if (matches.length !== 1) fail("prepared_source_cdhash_invalid");
  return matches[0][1].toLowerCase();
}

function hasExactKeys(value, keys) {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

function validateRecord(record, client, sourceDirectory) {
  if (
    !record
    || typeof record !== "object"
    || !hasExactKeys(record, ["cdhash", "key", "path", "sha256"])
    || record.key !== client.key
    || typeof record.path !== "string"
    || !isAbsolute(record.path)
    || dirname(record.path) !== sourceDirectory
    || basename(record.path) !== client.binary
    || !/^[a-f0-9]{64}$/u.test(record.sha256)
    || !/^[a-f0-9]{40}$/u.test(record.cdhash)
  ) {
    fail("prepared_source_manifest_invalid");
  }
  assertPlainAbsoluteFile(record.path, "prepared_source_artifact_invalid", true);
  if (sha256(record.path) !== record.sha256) fail("prepared_source_artifact_changed");
}

export function loadPreparedSourceSet(manifestPath) {
  assertPlainAbsoluteFile(manifestPath, "prepared_source_manifest_invalid");
  if ((lstatSync(manifestPath).mode & 0o777) !== 0o600) {
    fail("prepared_source_manifest_invalid");
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    fail("prepared_source_manifest_invalid");
  }
  if (
    !manifest
    || typeof manifest !== "object"
    || !hasExactKeys(manifest, ["agent", "clients", "platform", "schema_version"])
    || manifest.schema_version !== PREPARED_SOURCE_SCHEMA
    || manifest.platform !== "darwin"
    || !manifest.agent
    || manifest.agent.key !== "agent"
    || !hasExactKeys(manifest.agent, ["key", "path", "sha256"])
    || typeof manifest.agent.path !== "string"
    || !isAbsolute(manifest.agent.path)
    || !/^[a-f0-9]{64}$/u.test(manifest.agent.sha256)
    || Object.keys(manifest.clients || {}).sort().join(",") !== "claudeClient,codexClient,nextClient"
  ) {
    fail("prepared_source_manifest_invalid");
  }
  assertPlainAbsoluteFile(manifest.agent.path, "prepared_source_artifact_invalid", true);
  if (sha256(manifest.agent.path) !== manifest.agent.sha256) fail("prepared_source_artifact_changed");
  const sourceDirectory = dirname(manifest.agent.path);
  if (basename(manifest.agent.path) !== "measurably-agent") fail("prepared_source_manifest_invalid");
  for (const client of CLIENTS) {
    validateRecord(manifest.clients[client.key], client, sourceDirectory);
  }
  return manifest;
}

export function prepareSourceBuild(options, context = {}) {
  const platform = context.platform ?? process.platform;
  if (platform !== "darwin") fail("prepared_source_macos_required");
  if (!isAbsolute(options.repositoryRoot || "")) fail("repository_root_absolute_path_required");
  if (!isAbsolute(options.output || "")) fail("output_absolute_path_required");
  const cargoManifest = join(options.repositoryRoot, "Cargo.toml");
  assertPlainAbsoluteFile(cargoManifest, "repository_root_invalid");
  const targetDirectory = join(options.repositoryRoot, "target", "release");
  const paths = Object.fromEntries(
    CLIENTS.map((client) => [client.key, join(targetDirectory, client.binary)]),
  );
  const agentPath = join(targetDirectory, "measurably-agent");
  const plan = {
    schema_version: PREPARED_SOURCE_SCHEMA,
    action: "prepare-source-build",
    mode: options.apply ? "apply" : "plan",
    platform,
    repository_root: options.repositoryRoot,
    output: options.output,
    clients: paths,
    agent: agentPath,
    build_order: ["source-clients", "inspect-identities", "agent"],
  };
  if (!options.apply) return plan;

  const runner = context.runner ?? realRunner;
  const baseOptions = {
    cwd: options.repositoryRoot,
    env: context.env ?? process.env,
    timeoutMs: BUILD_TIMEOUT_MS,
  };
  runChecked(
    runner,
    context.cargoPath ?? "cargo",
    [
      "build",
      "--release",
      "--locked",
      "--target-dir",
      join(options.repositoryRoot, "target"),
      "--package",
      "measurably-cli-next",
      "--bins",
    ],
    baseOptions,
    "prepared_source_client_build_failed",
  );

  const identities = {};
  for (const client of CLIENTS) {
    assertPlainAbsoluteFile(paths[client.key], "prepared_source_client_missing", true);
    identities[client.key] = {
      key: client.key,
      path: paths[client.key],
      sha256: sha256(paths[client.key]),
      cdhash: inspectCdhash(
        runner,
        context.codesignPath ?? "/usr/bin/codesign",
        paths[client.key],
        baseOptions,
      ),
    };
  }

  const agentEnvironment = { ...baseOptions.env };
  for (const client of CLIENTS) {
    agentEnvironment[client.shaEnv] = identities[client.key].sha256;
    agentEnvironment[client.cdhashEnv] = identities[client.key].cdhash;
  }
  runChecked(
    runner,
    context.cargoPath ?? "cargo",
    [
      "build",
      "--release",
      "--locked",
      "--target-dir",
      join(options.repositoryRoot, "target"),
      "--package",
      "measurably-agent",
      "--bin",
      "measurably-agent",
    ],
    { ...baseOptions, env: agentEnvironment },
    "prepared_source_agent_build_failed",
  );
  assertPlainAbsoluteFile(agentPath, "prepared_source_agent_missing", true);

  for (const client of CLIENTS) {
    const currentSha = sha256(paths[client.key]);
    const currentCdhash = inspectCdhash(
      runner,
      context.codesignPath ?? "/usr/bin/codesign",
      paths[client.key],
      baseOptions,
    );
    if (currentSha !== identities[client.key].sha256 || currentCdhash !== identities[client.key].cdhash) {
      fail("prepared_source_client_changed_during_build");
    }
  }

  const manifest = {
    schema_version: PREPARED_SOURCE_SCHEMA,
    platform,
    agent: { key: "agent", path: agentPath, sha256: sha256(agentPath) },
    clients: identities,
  };
  atomicPrivateJson(options.output, manifest);
  loadPreparedSourceSet(options.output);
  return { ...plan, mode: "applied", manifest };
}

export function parsePreparedSourceArguments(argv) {
  const options = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply") {
      if (options.apply) fail("duplicate_argument");
      options.apply = true;
      continue;
    }
    const name = argument === "--repository-root"
      ? "repositoryRoot"
      : argument === "--output" ? "output" : null;
    const value = argv[index + 1];
    if (!name || !value || value.startsWith("--") || options[name]) fail("invalid_arguments");
    options[name] = value;
    index += 1;
  }
  return options;
}
