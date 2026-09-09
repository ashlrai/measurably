import { execFile } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const INTEGRATION_PROVIDERS = Object.freeze(["codex", "claude-code"]);
const PROVIDER_SET = new Set(INTEGRATION_PROVIDERS);
const MUTATING_ACTIONS = new Set(["install", "uninstall"]);
const ACTIONS = new Set(["plan", "status", ...MUTATING_ACTIONS]);
const SERVER_NAME = "measurably";
const STATUS_TIMEOUT_MS = 10_000;
const MUTATION_TIMEOUT_MS = 30_000;
const MAX_CHILD_OUTPUT_BYTES = 64 * 1024;

export class IntegrationError extends Error {
  constructor(code) {
    super(code);
    this.name = "IntegrationError";
    this.code = code;
  }
}

export function parseIntegrationCommand(args) {
  const action = args[0];
  if (!ACTIONS.has(action)) throw new IntegrationError("invalid_arguments");

  const options = { action, provider: action === "plan" || action === "status" ? "all" : null, apply: false, json: false };
  let providerSeen = false;
  for (let index = 1; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--json" || argument === "--apply") {
      const key = argument.slice(2);
      if (options[key]) throw new IntegrationError("invalid_arguments");
      options[key] = true;
      continue;
    }
    if (argument === "--provider") {
      const value = args[index + 1];
      if (!value || providerSeen || (!PROVIDER_SET.has(value) && value !== "all")) {
        throw new IntegrationError("invalid_arguments");
      }
      options.provider = value;
      providerSeen = true;
      index += 1;
      continue;
    }
    throw new IntegrationError("invalid_arguments");
  }

  if (MUTATING_ACTIONS.has(action)) {
    if (!options.apply || !PROVIDER_SET.has(options.provider)) {
      throw new IntegrationError("apply_required");
    }
  } else if (options.apply) {
    throw new IntegrationError("invalid_arguments");
  }

  return options;
}

function assertRuntimeFile(path, code) {
  if (!isAbsolute(path)) throw new IntegrationError(code);
  try {
    const canonical = realpathSync.native(path);
    if (!statSync(canonical).isFile()) throw new IntegrationError(code);
    return canonical;
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    throw new IntegrationError(code);
  }
}

export function resolveRuntimePaths({
  nodePath = process.execPath,
  cliPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "measurably.js"),
} = {}) {
  return Object.freeze({
    node: assertRuntimeFile(nodePath, "runtime_unavailable"),
    cli: assertRuntimeFile(cliPath, "runtime_unavailable"),
  });
}

function executableNames(command, platform, pathExt) {
  if (platform !== "win32") return [command];
  if (extname(command)) return [command];
  const extensions = (pathExt || ".COM;.EXE")
    .split(";")
    .map((value) => value.trim().toLowerCase())
    // Batch shims require a command shell. Refuse them rather than interpolate
    // absolute paths into shell text. Native Codex and Claude installers ship EXEs.
    .filter((value) => value === ".exe" || value === ".com");
  return [command, ...extensions.map((extension) => `${command}${extension}`)];
}

export function resolveHostExecutable(command, {
  platform = process.platform,
  pathValue = process.env.PATH || "",
  pathExt = process.env.PATHEXT || "",
} = {}) {
  if (!/^[a-z][a-z0-9-]*$/u.test(command)) throw new IntegrationError("host_unavailable");

  for (const directory of pathValue.split(delimiter)) {
    if (!directory) continue;
    for (const name of executableNames(command, platform, pathExt)) {
      const candidate = join(directory, name);
      try {
        accessSync(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
        const canonical = realpathSync.native(candidate);
        if (statSync(canonical).isFile() && isAbsolute(canonical)) return canonical;
      } catch {
        // Continue through the bounded PATH candidate set.
      }
    }
  }
  throw new IntegrationError("host_unavailable");
}

export function executeBoundedHostCommand({
  executable,
  args,
  timeoutMs,
  maxOutputBytes = MAX_CHILD_OUTPUT_BYTES,
}) {
  if (!isAbsolute(executable) || !Array.isArray(args) || args.some((arg) => typeof arg !== "string")) {
    return Promise.reject(new IntegrationError("host_unavailable"));
  }

  return new Promise((resolveResult, reject) => {
    execFile(executable, args, {
      encoding: "utf8",
      maxBuffer: maxOutputBytes,
      timeout: timeoutMs,
      windowsHide: true,
      shell: false,
    }, (error, stdout, stderr) => {
      if (!error) {
        resolveResult({ completed: true, exitCode: 0, notFound: false });
        return;
      }
      if (error.killed || error.code === "ETIMEDOUT") {
        reject(new IntegrationError("host_timeout"));
        return;
      }
      if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        reject(new IntegrationError("host_output_limit"));
        return;
      }
      if (error.code === "ENOENT" || error.code === "EACCES") {
        reject(new IntegrationError("host_unavailable"));
        return;
      }
      if (typeof error.code === "number") {
        const output = `${stdout || ""}\n${stderr || ""}`;
        const notFound = output.includes("No MCP server named 'measurably' found.") ||
          output.includes('No MCP server named "measurably".');
        resolveResult({ completed: true, exitCode: error.code, notFound });
        return;
      }
      reject(new IntegrationError("host_failed"));
    });
  });
}

function hostCommand(provider) {
  return provider === "codex" ? "codex" : "claude";
}

function commandPlan(provider, runtime) {
  if (provider === "codex") {
    return Object.freeze({
      status: Object.freeze(["mcp", "get", SERVER_NAME]),
      install: Object.freeze(["mcp", "add", SERVER_NAME, "--", runtime.node, runtime.cli, "mcp"]),
      uninstall: Object.freeze(["mcp", "remove", SERVER_NAME]),
    });
  }
  return Object.freeze({
    status: Object.freeze(["mcp", "get", SERVER_NAME]),
    install: Object.freeze([
      "mcp", "add", "--transport", "stdio", "--scope", "user", SERVER_NAME,
      "--", runtime.node, runtime.cli, "mcp",
    ]),
    uninstall: Object.freeze(["mcp", "remove", "--scope", "user", SERVER_NAME]),
  });
}

function selectedProviders(provider) {
  return provider === "all" ? [...INTEGRATION_PROVIDERS] : [provider];
}

function publicPlan(provider, runtime) {
  return {
    provider,
    host_command: hostCommand(provider),
    transport: "stdio",
    scope: provider === "claude-code" ? "user" : "shared-user-config",
    runtime,
    commands: commandPlan(provider, runtime),
  };
}

function baseReport(action, runtime, results) {
  return {
    schema_version: "integration-management.1",
    action,
    runtime,
    results,
    cmux: {
      state: "indirect",
      direct_integration: false,
      detail: "Codex or Claude Code launches Measurably normally inside cmux; panes and processes are not inspected.",
    },
    privacy: {
      prompt_content_read: false,
      chat_history_read: false,
      clipboard_read: false,
      child_output_returned: false,
      credentials_returned: false,
    },
  };
}

function closedErrorCode(error) {
  return error instanceof IntegrationError ? error.code : "host_failed";
}

export async function runIntegrationFlow(options, {
  runtime = resolveRuntimePaths(),
  findHost = resolveHostExecutable,
  execute = executeBoundedHostCommand,
} = {}) {
  const providers = selectedProviders(options.provider);
  if (options.action === "plan") {
    return baseReport(options.action, runtime, providers.map((provider) => publicPlan(provider, runtime)));
  }

  const results = [];
  for (const provider of providers) {
    const plan = commandPlan(provider, runtime);
    let executable;
    try {
      executable = findHost(hostCommand(provider));
      const before = await execute({
        executable,
        args: plan.status,
        timeoutMs: STATUS_TIMEOUT_MS,
        maxOutputBytes: MAX_CHILD_OUTPUT_BYTES,
      });
      if (before.exitCode !== 0 && !before.notFound) throw new IntegrationError("status_failed");
      const configuredBefore = before.exitCode === 0;

      if (options.action === "status") {
        results.push({ provider, state: configuredBefore ? "configured" : "not_configured" });
        continue;
      }

      if (options.action === "install" && configuredBefore) {
        results.push({ provider, state: "already_configured", changed: false });
        continue;
      }
      if (options.action === "uninstall" && !configuredBefore) {
        results.push({ provider, state: "not_configured", changed: false });
        continue;
      }

      const mutation = await execute({
        executable,
        args: plan[options.action],
        timeoutMs: MUTATION_TIMEOUT_MS,
        maxOutputBytes: MAX_CHILD_OUTPUT_BYTES,
      });
      if (mutation.exitCode !== 0) throw new IntegrationError("mutation_failed");

      const after = await execute({
        executable,
        args: plan.status,
        timeoutMs: STATUS_TIMEOUT_MS,
        maxOutputBytes: MAX_CHILD_OUTPUT_BYTES,
      });
      const configuredAfter = after.exitCode === 0;
      const verified = options.action === "install"
        ? configuredAfter
        : after.exitCode !== 0 && after.notFound;
      if (!verified) {
        throw new IntegrationError("verification_failed");
      }
      results.push({
        provider,
        state: options.action === "install" ? "configured" : "removed",
        changed: true,
      });
    } catch (error) {
      results.push({ provider, state: "error", error_code: closedErrorCode(error) });
    }
  }

  return baseReport(options.action, runtime, results);
}
