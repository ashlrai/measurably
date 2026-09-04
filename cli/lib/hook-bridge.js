import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const MAX_HOOK_INPUT_BYTES = 64 * 1024;
const MAX_PROMPT_BYTES = 10_000;
const CLIENT_DEADLINE_MS = 1_500;
const CLIENT_KILL_GRACE_MS = 100;
const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

function cleanReference(value) {
  return typeof value === "string" && REFERENCE_PATTERN.test(value) ? value : null;
}

export function adaptOfficialHookInput(provider, input, now = Date.now, createInvocationRef = randomUUID) {
  if (provider !== "codex" && provider !== "claude") throw new Error("unsupported_provider");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_input");
  if (input.hook_event_name !== "UserPromptSubmit") throw new Error("unsupported_event");
  if (typeof input.prompt !== "string" || input.prompt.length === 0) throw new Error("invalid_prompt");
  if (Buffer.byteLength(input.prompt, "utf8") > MAX_PROMPT_BYTES) throw new Error("payload_too_large");

  const sessionId = cleanReference(input.session_id);
  const providerTurnId = cleanReference(input.turn_id) || cleanReference(input.prompt_id) || cleanReference(input.message_id);
  // Codex documents a replay-stable turn_id. Claude Code's documented
  // UserPromptSubmit payload does not include a per-prompt identifier, so a
  // fresh, non-content-derived UUID identifies this one hook invocation.
  // Never derive this value from the prompt or transcript path.
  const invocationRef = providerTurnId || (provider === "claude" ? cleanReference(createInvocationRef()) : null);
  if (!invocationRef) throw new Error("provider_reference_unavailable");
  return {
    protocol_version: "hook-client.1",
    invocation_ref: invocationRef,
    session_id: sessionId,
    occurred_at_ms: Math.max(1, Math.trunc(now())),
    prompt: input.prompt,
  };
}

export async function readBoundedJson(stream = process.stdin) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.byteLength;
    if (total > MAX_HOOK_INPUT_BYTES) throw new Error("payload_too_large");
    chunks.push(bytes);
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new Error("invalid_input");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("invalid_input");
  }
}

export function parseBridgeArguments(args) {
  const values = {};
  for (const argument of args) {
    const separator = argument.indexOf("=");
    if (separator < 1) throw new Error("invalid_arguments");
    const key = argument.slice(0, separator);
    const value = argument.slice(separator + 1);
    if (!new Set(["--provider", "--client", "--managed-by"]).has(key) || key in values || !value) {
      throw new Error("invalid_arguments");
    }
    values[key] = value;
  }
  if (values["--managed-by"] !== "dev.measurably.hook-v1") throw new Error("invalid_arguments");
  if (!values["--client"] || !values["--provider"]) throw new Error("invalid_arguments");
  return { provider: values["--provider"], clientPath: values["--client"] };
}

function clientEnvironment(environment) {
  const allowed = [
    "HOME", "USERPROFILE", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME",
    "LOCALAPPDATA", "APPDATA", "TMPDIR", "TEMP", "TMP", "PATH",
    "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "DBUS_SESSION_BUS_ADDRESS",
  ];
  return Object.fromEntries(allowed.flatMap((key) => environment[key] ? [[key, environment[key]]] : []));
}

export function sendToClient(clientPath, envelope, environment = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(clientPath, [], {
      stdio: ["pipe", "ignore", "pipe"],
      windowsHide: true,
      env: clientEnvironment(environment),
    });
    let errorBytes = 0;
    let settled = false;
    let forceKillTimer;
    const settle = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      clearTimeout(forceKillTimer);
      callback();
    };
    const deadlineTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      forceKillTimer = setTimeout(() => child.kill("SIGKILL"), CLIENT_KILL_GRACE_MS);
      forceKillTimer.unref();
      reject(new Error("client_timeout"));
    }, CLIENT_DEADLINE_MS);
    deadlineTimer.unref();
    child.stderr.on("data", (chunk) => {
      // Drain boundedly without forwarding client output, which could include
      // provider-specific diagnostics. The hook's own errors stay content-free.
      errorBytes += chunk.byteLength;
      if (errorBytes > 4096) child.stderr.destroy();
    });
    child.once("error", () => settle(() => reject(new Error("client_unavailable"))));
    child.once("close", (code) => settle(() => code === 0 ? resolve() : reject(new Error("client_failed"))));
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(envelope));
  });
}

function errorCode(error) {
  const allowed = new Set([
    "invalid_arguments",
    "invalid_input",
    "invalid_prompt",
    "payload_too_large",
    "unsupported_event",
    "unsupported_provider",
    "client_unavailable",
    "client_failed",
    "client_timeout",
    "provider_reference_unavailable",
  ]);
  return error instanceof Error && allowed.has(error.message) ? error.message : "internal_error";
}

export async function runBridge(args = process.argv.slice(2), stream = process.stdin) {
  try {
    const options = parseBridgeArguments(args);
    const input = await readBoundedJson(stream);
    const envelope = adaptOfficialHookInput(options.provider, input);
    await sendToClient(options.clientPath, envelope);
  } catch (error) {
    // Measurement is observational: it must never block or mutate the prompt.
    process.stderr.write(`measurably_hook_error: ${errorCode(error)}\n`);
  }
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) await runBridge();
