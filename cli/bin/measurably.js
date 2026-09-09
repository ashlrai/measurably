#!/usr/bin/env node

/**
 * Measurably CLI — Track AI effectiveness from your terminal
 *
 * Commands:
 *   score --stdin   Score a prompt from bounded UTF-8 stdin
 *   rewrite         Rewrite bounded stdin with local rules or an explicit loopback model
 *   next --stdin    Recommend the next prompt from bounded JSON context
 *   track <tool> --stdin  Score from stdin and record metadata for a tool
 *   login --token-stdin   Read and save an auth token from bounded stdin
 *   status          Show current config and recent stats
 *   doctor          Report content-free local integration readiness
 *   integrations    Plan, inspect, install, or remove local MCP host configuration
 *   mcp             Serve deterministic local prompt tools over stdio MCP
 *   --version       Print the installed CLI version
 *   help            Show this help message
 */

import { scorePrompt } from "../lib/scoring-engine.js";
import {
  MAX_PROMPT_BYTES,
  PROMPT_ACTIONS,
  transformPromptLocally,
} from "../lib/prompt-actions.js";
import {
  MAX_NEXT_CONTEXT_BYTES,
  parseNextPromptContext,
  suggestNextPrompt,
} from "../lib/prompt-intelligence.js";
import {
  SUPPORTED_HOOK_PROVIDERS,
  hookStatus,
  installHook,
  resolveHookClient,
  uninstallHook,
} from "../lib/hook-config.js";
import { createDoctorReport } from "../lib/doctor.js";
import { CLI_VERSION } from "../lib/package-metadata.js";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";
const TEAL = "\x1b[36m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
function scoreColor(score) {
  if (score >= 75) return GREEN;
  if (score >= 50) return YELLOW;
  return RED;
}

function bar(score, width = 20) {
  const filled = Math.round((score / 100) * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

function printScore(result) {
  const c = scoreColor(result.overall);
  console.log();
  console.log(`${BOLD}  AES Score: ${c}${result.overall}${RESET}${DIM} / 100${RESET}`);
  console.log(`${DIM}  ${result.promptLength} chars · ${result.estimatedTokens} tokens${RESET}`);
  console.log();

  const dims = [
    ["Specificity", result.dimensions.specificity],
    ["Context", result.dimensions.contextEngineering],
    ["Structure", result.dimensions.taskDecomposition],
    ["Iteration", result.dimensions.iterationQuality],
    ["Efficiency", result.dimensions.tokenEfficiency],
    ["Output Spec", result.dimensions.outputSpecification],
  ];

  for (const [name, score] of dims) {
    const color = scoreColor(score);
    const padded = name.padEnd(12);
    console.log(`  ${DIM}${padded}${RESET} ${color}${bar(score)}${RESET} ${color}${String(score).padStart(3)}${RESET}`);
  }
  console.log();
}

async function readBoundedUtf8Stdin(maxBytes) {
  if (process.stdin.isTTY) throw new Error("invalid_arguments");

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += bytes.byteLength;
    if (totalBytes > maxBytes) throw new Error("payload_too_large");
    chunks.push(bytes);
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new Error("invalid_input");
  }
}

const MAX_CLI_TOKEN_BYTES = 256;
const CLI_TOKEN_PATTERN = /^msr_[a-f0-9]{64}$/;

function requireExactFlag(args, flag) {
  if (args.length !== 1 || args[0] !== flag) throw new Error("invalid_arguments");
}

function requireTrackFlags(args) {
  if (args.length !== 2 || args[1] !== "--stdin") throw new Error("invalid_arguments");
  const tool = args[0];
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(tool)) throw new Error("invalid_arguments");
  return tool;
}

function requirePrompt(input) {
  if (input.trim().length === 0) throw new Error("prompt_empty");
  return input;
}

function requireCliToken(input) {
  const token = input.trim();
  if (!CLI_TOKEN_PATTERN.test(token)) throw new Error("invalid_token");
  return token;
}

function reportPrivateInputError(command, error) {
  const message = error instanceof Error ? error.message : "invalid_input";
  const allowed = new Set(["invalid_arguments", "payload_too_large", "prompt_empty", "invalid_token"]);
  const code = allowed.has(message) ? message : "invalid_input";
  console.error(`measurably_${command}_error: ${code}`);
  process.exitCode = code === "payload_too_large" ? 3 : 2;
}

function parseNextFlags(args) {
  if (args.some((arg) => arg !== "--stdin" && arg !== "--json")) {
    throw new Error("invalid_arguments");
  }
  if (args.filter((arg) => arg === "--stdin").length !== 1) {
    throw new Error("invalid_arguments");
  }
  if (args.filter((arg) => arg === "--json").length > 1) {
    throw new Error("invalid_arguments");
  }
  return { json: args.includes("--json") };
}

function parseRewriteFlags(args) {
  const values = {};
  let stdin = false;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--stdin" || argument === "--json") {
      if ((argument === "--stdin" && stdin) || (argument === "--json" && json)) {
        throw new Error("invalid_arguments");
      }
      if (argument === "--stdin") stdin = true;
      else json = true;
      continue;
    }
    if (!["--action", "--local-runtime", "--endpoint", "--model"].includes(argument)) {
      throw new Error("invalid_arguments");
    }
    const key = argument.slice(2);
    const value = args[index + 1];
    if (!value || value.startsWith("--") || Object.hasOwn(values, key)) {
      throw new Error("invalid_arguments");
    }
    values[key] = value;
    index += 1;
  }

  if (!stdin) throw new Error("invalid_arguments");
  const action = values.action;
  if (!PROMPT_ACTIONS.includes(action)) throw new Error("invalid_arguments");
  const localKeys = ["local-runtime", "endpoint", "model"];
  const localCount = localKeys.filter((key) => Object.hasOwn(values, key)).length;
  if (localCount !== 0 && localCount !== localKeys.length) {
    throw new Error("invalid_arguments");
  }
  if (localCount && !["ollama", "openai-compatible"].includes(values["local-runtime"])) {
    throw new Error("invalid_arguments");
  }
  return {
    action,
    json,
    localModel: localCount
      ? { runtime: values["local-runtime"], endpoint: values.endpoint, model: values.model }
      : null,
  };
}

function reportNextError(error) {
  const code = error instanceof Error && error.message === "payload_too_large"
    ? "payload_too_large"
    : error instanceof Error && error.message === "invalid_arguments"
      ? "invalid_arguments"
      : "invalid_input";
  console.error(`measurably_next_error: ${code}`);
  process.exitCode = code === "payload_too_large" ? 3 : 2;
}

function reportRewriteError(error) {
  const message = error instanceof Error ? error.message : "invalid_input";
  const code = message === "payload_too_large" || message === "prompt_too_long"
    ? "payload_too_large"
    : message === "invalid_arguments"
      ? "invalid_arguments"
      : message === "prompt_empty"
        ? "prompt_empty"
        : new Set([
            "invalid_local_model_config",
            "invalid_local_model_request",
            "local_model_unavailable",
            "local_model_timeout",
            "local_model_invalid_response",
          ]).has(message)
          ? message
        : "invalid_input";
  console.error(`measurably_rewrite_error: ${code}`);
  process.exitCode = code === "payload_too_large" ? 3 : 2;
}

function parseDoctorFlags(args) {
  if (args.length === 0) return { json: false };
  if (args.length === 1 && args[0] === "--json") return { json: true };
  throw new Error("invalid_arguments");
}

function printDoctorReport(report, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }

  const readiness = (state) => state === "ready" || state === "configured"
    ? `${GREEN}${state}${RESET}`
    : `${YELLOW}${state.replaceAll("_", " ")}${RESET}`;
  console.log();
  console.log(`${BOLD}  Measurably doctor${RESET}`);
  console.log(`  ${DIM}Platform:${RESET} ${report.platform} (${report.architecture})`);
  console.log();
  console.log(`  ${BOLD}Local capabilities${RESET}`);
  console.log(`  Rules             ${readiness(report.local_capabilities.rules.state)}`);
  console.log(`  Local model       ${readiness(report.local_capabilities.local_model_rewrite.state)} ${DIM}(not probed)${RESET}`);
  console.log(`  Local voice       ${readiness(report.local_capabilities.local_voice.state)} ${DIM}(not probed)${RESET}`);
  console.log(`  Local MCP         ${readiness(report.local_capabilities.local_mcp.state)} ${DIM}(stdio; configuration and host acceptance not checked)${RESET}`);
  console.log();
  console.log(`  ${BOLD}Integrations${RESET}`);
  console.log(`  Local agent       ${readiness(report.local_agent.state)}`);
  console.log(`  Codex hooks       ${readiness(report.integrations.codex.state)}`);
  console.log(`  Claude Code hooks ${readiness(report.integrations.claude_code.state)}`);
  console.log(`  cmux              ${readiness(report.integrations.cmux.state)} ${DIM}(provider-hook coexistence only)${RESET}`);
  console.log(`  Codex Desktop     ${readiness(report.integrations.codex_desktop.state)}`);
  console.log(`  Claude Desktop    ${readiness(report.integrations.claude_desktop.state)}`);
  console.log(`  Claude CoWork     ${readiness(report.integrations.claude_cowork.state)}`);
  console.log();
  console.log(`  ${BOLD}Distribution${RESET}`);
  console.log(`  CLI               ${readiness(report.distribution.cli.state)}`);
  console.log(`  Desktop           ${readiness(report.distribution.desktop.state)} ${DIM}(trusted installer unavailable)${RESET}`);
  console.log(`  Browser extension ${readiness(report.distribution.browser_extension.state)} ${DIM}(direct archive available; not live-checked; store package unavailable)${RESET}`);
  console.log();
  console.log(`  ${DIM}No prompts, clipboard data, chat history, credentials, processes, or network endpoints were read or changed.${RESET}`);
  console.log();
}

function parseHooksCommand(args) {
  const action = args[0];
  if (!new Set(["install", "status", "uninstall"]).has(action)) throw new Error("invalid_arguments");
  const options = {
    action,
    provider: "all",
    json: false,
    clients: {},
  };
  for (let index = 1; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--json") {
      if (options.json) throw new Error("invalid_arguments");
      options.json = true;
      continue;
    }
    if (new Set(["--provider", "--codex-client", "--claude-client"]).has(argument)) {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("invalid_arguments");
      index += 1;
      if (argument === "--provider") {
        if (!new Set(["all", ...SUPPORTED_HOOK_PROVIDERS]).has(value)) throw new Error("invalid_arguments");
        options.provider = value;
      } else {
        const provider = argument === "--codex-client" ? "codex" : "claude";
        options.clients[provider] = resolve(value);
      }
      continue;
    }
    throw new Error("invalid_arguments");
  }
  if (action !== "install" && Object.keys(options.clients).length > 0) throw new Error("invalid_arguments");
  return options;
}

function selectedProviders(provider) {
  return provider === "all" ? [...SUPPORTED_HOOK_PROVIDERS] : [provider];
}

function printHookResults(action, results, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ schema_version: "hook-management.1", action, results })}\n`);
    return;
  }
  console.log();
  console.log(`${BOLD}  Measurably hooks${RESET}`);
  for (const result of results) {
    const state = result.error
      ? `${RED}error (${result.error})${RESET}`
      : result.state === "installed" || result.changed
        ? `${GREEN}${result.state || (action === "uninstall" ? "removed" : "installed")}${RESET}`
        : `${DIM}${result.state || "unchanged"}${RESET}`;
    console.log(`  ${result.provider.padEnd(7)} ${state}`);
    console.log(`           ${DIM}${result.filePath}${RESET}`);
    if (result.backupPath) console.log(`           ${DIM}backup: ${result.backupPath}${RESET}`);
    if (result.cmuxDetected) console.log(`           ${DIM}cmux/shared hooks preserved${RESET}`);
  }
  console.log();
}

async function manageHooks(args) {
  let options;
  try {
    options = parseHooksCommand(args);
  } catch {
    console.error("measurably_hooks_error: invalid_arguments");
    process.exitCode = 2;
    return;
  }

  if (process.platform === "win32" && options.provider === "all" && options.action !== "status") {
    console.error("measurably_hooks_error: unsupported_platform");
    process.exitCode = 3;
    return;
  }

  const providers = selectedProviders(options.provider);
  const homeDirectory = homedir();
  const bridgePath = join(dirname(fileURLToPath(import.meta.url)), "..", "lib", "hook-bridge.js");
  const results = [];
  for (const provider of providers) {
    try {
      if (options.action === "status") {
        results.push(hookStatus({ provider, homeDirectory }));
        continue;
      }
      if (options.action === "uninstall") {
        const result = uninstallHook({ provider, homeDirectory });
        results.push({ ...result, state: result.changed ? "removed" : "not-installed" });
        continue;
      }
      const clientPath = options.clients[provider] || resolveHookClient(provider);
      if (!clientPath) throw new Error("client_not_found");
      const result = installHook({ provider, homeDirectory, clientPath, bridgePath });
      results.push({ ...result, state: result.changed ? "installed" : "installed" });
    } catch (error) {
      results.push({
        provider,
        filePath: hookStatus({ provider, homeDirectory }).filePath,
        state: "error",
        error: error instanceof Error ? error.message : "unknown_error",
      });
      process.exitCode = 1;
    }
  }
  printHookResults(options.action, results, options.json);
}

function printIntegrationReport(report, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }

  console.log();
  console.log(`${BOLD}  Measurably integrations${RESET} ${DIM}(${report.action})${RESET}`);
  for (const result of report.results) {
    if (report.action === "plan") {
      console.log(`  ${BOLD}${result.provider}${RESET}`);
      console.log(`    ${DIM}node:${RESET} ${result.runtime.node}`);
      console.log(`    ${DIM}cli:${RESET}  ${result.runtime.cli}`);
      console.log(`    ${DIM}install argv:${RESET} ${JSON.stringify(result.commands.install)}`);
      console.log(`    ${DIM}remove argv:${RESET}  ${JSON.stringify(result.commands.uninstall)}`);
      continue;
    }
    const state = result.state === "configured" || result.state === "removed"
      ? `${GREEN}${result.state}${RESET}`
      : result.state === "error"
        ? `${RED}error (${result.error_code})${RESET}`
        : `${YELLOW}${result.state.replaceAll("_", " ")}${RESET}`;
    console.log(`  ${result.provider.padEnd(11)} ${state}`);
  }
  console.log(`  ${DIM}cmux support is indirect; no panes, prompts, history, credentials, or host output are returned.${RESET}`);
  console.log();
}

async function manageIntegrations(args) {
  let options;
  try {
    const { parseIntegrationCommand, runIntegrationFlow } = await import("../lib/integrations.js");
    options = parseIntegrationCommand(args);
    const report = await runIntegrationFlow(options);
    printIntegrationReport(report, options.json);
    if (report.results.some((result) => result.state === "error")) process.exitCode = 1;
  } catch (error) {
    const allowed = new Set(["invalid_arguments", "apply_required", "runtime_unavailable"]);
    const code = error && typeof error === "object" && allowed.has(error.code)
      ? error.code
      : "integration_failed";
    console.error(`measurably_integrations_error: ${code}`);
    process.exitCode = code === "integration_failed" || code === "runtime_unavailable" ? 1 : 2;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || "help";

  switch (command) {
    case "--version":
    case "-v": {
      if (args.length !== 1) {
        console.error("measurably_version_error: invalid_arguments");
        process.exitCode = 2;
        break;
      }
      process.stdout.write(`${CLI_VERSION}\n`);
      break;
    }

    case "score": {
      try {
        requireExactFlag(args.slice(1), "--stdin");
        const text = requirePrompt(await readBoundedUtf8Stdin(MAX_PROMPT_BYTES));
        printScore(scorePrompt(text));
      } catch (error) {
        reportPrivateInputError("score", error);
      }
      break;
    }

    case "next": {
      try {
        const flags = parseNextFlags(args.slice(1));
        const input = await readBoundedUtf8Stdin(MAX_NEXT_CONTEXT_BYTES);
        let decoded;
        try {
          decoded = JSON.parse(input);
        } catch {
          throw new Error("invalid_input");
        }
        const context = parseNextPromptContext(decoded);
        const suggestion = suggestNextPrompt(context);
        process.stdout.write(flags.json ? `${JSON.stringify(suggestion)}\n` : `${suggestion.prompt}\n`);
      } catch (error) {
        reportNextError(error);
      }
      break;
    }

    case "rewrite": {
      try {
        const flags = parseRewriteFlags(args.slice(1));
        const input = await readBoundedUtf8Stdin(MAX_PROMPT_BYTES);
        const result = flags.localModel
          ? await import("../lib/local-model.js").then(({ rewriteWithLocalModel }) =>
              rewriteWithLocalModel({ ...flags.localModel, action: flags.action, prompt: input })
            )
          : transformPromptLocally(input, flags.action);
        process.stdout.write(flags.json ? `${JSON.stringify(result)}\n` : `${result.prompt}\n`);
      } catch (error) {
        reportRewriteError(error);
      }
      break;
    }

    case "hooks": {
      await manageHooks(args.slice(1));
      break;
    }

    case "integrations": {
      await manageIntegrations(args.slice(1));
      break;
    }

    case "track": {
      let tool;
      let text;
      try {
        tool = requireTrackFlags(args.slice(1));
        text = requirePrompt(await readBoundedUtf8Stdin(MAX_PROMPT_BYTES));
      } catch (error) {
        reportPrivateInputError("track", error);
        break;
      }
      const { syncScore } = await import("../lib/api.js");
      const result = scorePrompt(text);
      printScore(result);

      try {
        await syncScore({
          tool,
          score: result.overall,
          dimensions: result.dimensions,
          promptLength: result.promptLength,
          estimatedTokens: result.estimatedTokens,
          timestamp: result.timestamp,
        });
        console.log(`${GREEN}  ✓ Synced to dashboard${RESET}`);
      } catch (err) {
        console.log(`${YELLOW}  ⚠ ${err.message}${RESET}`);
      }
      break;
    }

    case "login": {
      const { getApiUrl, setToken } = await import("../lib/config.js");
      if (args.length === 1) {
        console.log(`${BOLD}  ${TEAL}Login to Measurably${RESET}`);
        console.log();
        console.log(`  ${DIM}1. Go to ${TEAL}${getApiUrl()}/dashboard/settings${RESET}`);
        console.log(`  ${DIM}2. Generate a CLI token${RESET}`);
        console.log(`  ${DIM}3. Pipe it over stdin: ${TEAL}measurably login --token-stdin${RESET}`);
        console.log();
        break;
      }
      try {
        requireExactFlag(args.slice(1), "--token-stdin");
        const token = requireCliToken(await readBoundedUtf8Stdin(MAX_CLI_TOKEN_BYTES));
        setToken(token);
        console.log(`${GREEN}  ✓ Token saved. Run 'measurably status' to verify.${RESET}`);
      } catch (error) {
        reportPrivateInputError("login", error);
      }
      break;
    }

    case "status": {
      const { loadConfig } = await import("../lib/config.js");
      const config = loadConfig();
      console.log();
      console.log(`${BOLD}  Measurably CLI${RESET} ${DIM}v${CLI_VERSION}${RESET}`);
      console.log(`  ${DIM}API:${RESET} ${config.apiUrl || "https://measurably.dev"}`);
      console.log(`  ${DIM}Auth:${RESET} ${config.token ? `${GREEN}logged in${RESET}` : `${YELLOW}not logged in${RESET}`}`);
      console.log();
      break;
    }

    case "doctor": {
      try {
        const flags = parseDoctorFlags(args.slice(1));
        printDoctorReport(createDoctorReport(), flags.json);
      } catch {
        console.error("measurably_doctor_error: invalid_arguments");
        process.exitCode = 2;
      }
      break;
    }

    case "mcp": {
      if (args.length !== 1) {
        console.error("measurably_mcp_error: invalid_arguments");
        process.exitCode = 2;
        break;
      }
      try {
        const { runMcpServer } = await import("../lib/mcp-server.js");
        await runMcpServer();
      } catch {
        console.error("measurably_mcp_error: server_unavailable");
        process.exitCode = 1;
      }
      break;
    }

    case "help":
    default: {
      console.log();
      console.log(`${BOLD}  ${TEAL}Measurably CLI${RESET} ${DIM}v${CLI_VERSION} — Track AI effectiveness from your terminal${RESET}`);
      console.log();
      console.log(`  ${BOLD}Commands:${RESET}`);
      console.log(`    ${TEAL}score --stdin${RESET}         Score a prompt from bounded UTF-8 stdin`);
      console.log(`    ${TEAL}rewrite --action <name> --stdin${RESET}`);
      console.log(`                          Rewrite with enhance, polish, formalize, shorten, or structure`);
      console.log(`    ${TEAL}rewrite --action <name> --stdin --local-runtime <runtime>${RESET}`);
      console.log(`                          Use ollama or openai-compatible with --endpoint and --model`);
      console.log(`    ${TEAL}next --stdin${RESET}          Suggest the next prompt from local JSON context`);
      console.log(`    ${TEAL}next --stdin --json${RESET}   Emit a structured local suggestion`);
      console.log(`    ${TEAL}hooks install${RESET}        Add non-destructive Codex and Claude Code hooks`);
      console.log(`    ${TEAL}hooks status${RESET}         Inspect Codex and Claude Code hook state`);
      console.log(`    ${TEAL}hooks uninstall${RESET}      Remove only Measurably-owned hook handlers`);
      console.log(`    ${TEAL}integrations plan${RESET}    Preview exact local MCP host commands`);
      console.log(`    ${TEAL}integrations status${RESET}  Check Codex and Claude Code MCP configuration`);
      console.log(`    ${TEAL}integrations install --provider <host> --apply${RESET}`);
      console.log(`                          Configure one host after explicit mutation consent`);
      console.log(`    ${TEAL}integrations uninstall --provider <host> --apply${RESET}`);
      console.log(`                          Remove only the Measurably MCP entry from one host`);
      console.log(`    ${TEAL}track${RESET} <tool> --stdin Score stdin and sync content-free metadata`);
      console.log(`    ${TEAL}login --token-stdin${RESET}   Save a token read from bounded stdin`);
      console.log(`    ${TEAL}login${RESET}                 Show login instructions`);
      console.log(`    ${TEAL}status${RESET}                Show config and auth state`);
      console.log(`    ${TEAL}doctor${RESET}                Report content-free local integration readiness`);
      console.log(`    ${TEAL}mcp${RESET}                   Serve deterministic local tools over stdio MCP`);
      console.log(`    ${TEAL}--version${RESET}             Print the installed CLI version`);
      console.log(`    ${TEAL}help${RESET}                  Show this help`);
      console.log();
      console.log(`  ${BOLD}Tools:${RESET} claude-code, cursor, codex, cli`);
      console.log();
      console.log(`  ${BOLD}Examples:${RESET}`);
      const scoreExample = process.platform === "win32"
        ? "Get-Content -Raw -Encoding utf8 prompt.txt | measurably score --stdin"
        : "measurably score --stdin < prompt.txt";
      console.log(`    ${DIM}$ ${scoreExample}${RESET}`);
      const rewriteExample = process.platform === "win32"
        ? "Get-Content -Raw -Encoding utf8 prompt.txt | measurably rewrite --action enhance --stdin"
        : "measurably rewrite --action enhance --stdin < prompt.txt";
      console.log(`    ${DIM}$ ${rewriteExample}${RESET}`);
      const nextExample = process.platform === "win32"
        ? "Get-Content -Raw -Encoding utf8 context.json | measurably next --stdin"
        : "measurably next --stdin < context.json";
      console.log(`    ${DIM}$ ${nextExample}${RESET}`);
      const trackExample = process.platform === "win32"
        ? "Get-Content -Raw -Encoding utf8 prompt.txt | measurably track claude-code --stdin"
        : "measurably track claude-code --stdin < prompt.txt";
      console.log(`    ${DIM}$ ${trackExample}${RESET}`);
      const loginExample = process.platform === "win32"
        ? "Get-Clipboard | measurably login --token-stdin"
        : process.platform === "darwin"
          ? "pbpaste | measurably login --token-stdin"
          : "wl-paste -n | measurably login --token-stdin";
      console.log(`    ${DIM}$ ${loginExample}${RESET}`);
      console.log();
    }
  }
}

main().catch(err => {
  console.error(`${RED}Error: ${err.message}${RESET}`);
  process.exit(1);
});
