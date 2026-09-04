#!/usr/bin/env node

/**
 * Measurably CLI — Track AI effectiveness from your terminal
 *
 * Commands:
 *   score <text>    Score a prompt and display the breakdown
 *   score           Score from stdin (pipe-friendly)
 *   rewrite         Rewrite a prompt from bounded stdin with local rules
 *   next --stdin    Recommend the next prompt from bounded JSON context
 *   track <tool>    Record a scored prompt for a specific tool
 *   login           Authenticate with your Measurably account
 *   status          Show current config and recent stats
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

async function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve(null);
      return;
    }
    let data = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", chunk => data += chunk);
    process.stdin.on("end", () => resolve(data.trim()));
  });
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
  const allowed = new Set(["--action", "--stdin", "--json", ...PROMPT_ACTIONS]);
  if (args.some((arg) => !allowed.has(arg))) throw new Error("invalid_arguments");
  if (args.filter((arg) => arg === "--stdin").length !== 1) throw new Error("invalid_arguments");
  if (args.filter((arg) => arg === "--json").length > 1) throw new Error("invalid_arguments");
  if (args.filter((arg) => arg === "--action").length !== 1) throw new Error("invalid_arguments");

  const actionIndex = args.indexOf("--action");
  const action = args[actionIndex + 1];
  if (!PROMPT_ACTIONS.includes(action)) throw new Error("invalid_arguments");
  if (args.filter((arg) => PROMPT_ACTIONS.includes(arg)).length !== 1) {
    throw new Error("invalid_arguments");
  }
  return { action, json: args.includes("--json") };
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
        : "invalid_input";
  console.error(`measurably_rewrite_error: ${code}`);
  process.exitCode = code === "payload_too_large" ? 3 : 2;
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || "help";

  switch (command) {
    case "score": {
      let text = args.slice(1).join(" ");
      if (!text) text = await readStdin();
      if (!text) {
        console.log(`${DIM}Usage: measurably score "your prompt here"${RESET}`);
        console.log(`${DIM}   or: echo "your prompt" | measurably score${RESET}`);
        process.exit(1);
      }
      const result = scorePrompt(text);
      printScore(result);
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
        const result = transformPromptLocally(input, flags.action);
        process.stdout.write(flags.json ? `${JSON.stringify(result)}\n` : `${result.prompt}\n`);
      } catch (error) {
        reportRewriteError(error);
      }
      break;
    }

    case "track": {
      const { syncScore } = await import("../lib/api.js");
      const tool = args[1] || "cli";
      let text = args.slice(2).join(" ");
      if (!text) text = await readStdin();
      if (!text) {
        console.log(`${DIM}Usage: measurably track <tool> "your prompt"${RESET}`);
        console.log(`${DIM}Tools: claude-code, cursor, codex, cli${RESET}`);
        process.exit(1);
      }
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
      const tokenFlag = args.indexOf("--token");
      if (tokenFlag !== -1 && args[tokenFlag + 1]) {
        // Token-based login: measurably login --token msr_xxx
        const token = args[tokenFlag + 1];
        setToken(token);
        console.log(`${GREEN}  ✓ Token saved. Run 'measurably status' to verify.${RESET}`);
      } else if (args[1] && !args[1].startsWith("--")) {
        // Legacy: open browser for token
        console.log(`${TEAL}  Opening Measurably settings to generate a CLI token...${RESET}`);
        const url = `${getApiUrl()}/dashboard/settings`;
        // Try to open browser
        import("child_process").then(({ exec }) => {
          const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
          exec(`${cmd} "${url}"`, (err) => {
            if (err) console.log(`${DIM}  Open ${url} in your browser${RESET}`);
          });
        });
        console.log();
        console.log(`${DIM}  1. Go to Settings → CLI Token → Generate${RESET}`);
        console.log(`${DIM}  2. Copy the token${RESET}`);
        console.log(`${DIM}  3. Run: measurably login --token <your-token>${RESET}`);
        console.log();
      } else {
        console.log(`${BOLD}  ${TEAL}Login to Measurably${RESET}`);
        console.log();
        console.log(`  ${DIM}Option 1:${RESET} Token auth (recommended)`);
        console.log(`    ${DIM}1. Go to ${TEAL}${getApiUrl()}/dashboard/settings${RESET}`);
        console.log(`    ${DIM}2. Generate a CLI token${RESET}`);
        console.log(`    ${DIM}3. Run: ${TEAL}measurably login --token <your-token>${RESET}`);
        console.log();
      }
      break;
    }

    case "status": {
      const { loadConfig } = await import("../lib/config.js");
      const config = loadConfig();
      console.log();
      console.log(`${BOLD}  Measurably CLI${RESET} ${DIM}v0.1.0${RESET}`);
      console.log(`  ${DIM}API:${RESET} ${config.apiUrl || "https://measurably.dev"}`);
      console.log(`  ${DIM}Auth:${RESET} ${config.token ? `${GREEN}logged in${RESET}` : `${YELLOW}not logged in${RESET}`}`);
      console.log();
      break;
    }

    case "help":
    default: {
      console.log();
      console.log(`${BOLD}  ${TEAL}Measurably CLI${RESET} ${DIM}— Track AI effectiveness from your terminal${RESET}`);
      console.log();
      console.log(`  ${BOLD}Commands:${RESET}`);
      console.log(`    ${TEAL}score${RESET} <text>          Score a prompt and display breakdown`);
      console.log(`    ${TEAL}score${RESET}                 Score from stdin (pipe-friendly)`);
      console.log(`    ${TEAL}rewrite --action <name> --stdin${RESET}`);
      console.log(`                          Rewrite with enhance, polish, formalize, shorten, or structure`);
      console.log(`    ${TEAL}next --stdin${RESET}          Suggest the next prompt from local JSON context`);
      console.log(`    ${TEAL}next --stdin --json${RESET}   Emit a structured local suggestion`);
      console.log(`    ${TEAL}track${RESET} <tool> <text>   Score and sync to dashboard`);
      console.log(`    ${TEAL}login${RESET} --token <tok>   Save CLI auth token`);
      console.log(`    ${TEAL}login${RESET}                 Show login instructions`);
      console.log(`    ${TEAL}status${RESET}                Show config and auth state`);
      console.log(`    ${TEAL}help${RESET}                  Show this help`);
      console.log();
      console.log(`  ${BOLD}Tools:${RESET} claude-code, cursor, codex, cli`);
      console.log();
      console.log(`  ${BOLD}Examples:${RESET}`);
      console.log(`    ${DIM}$ measurably score "Write a Python function to merge two sorted lists"${RESET}`);
      console.log(`    ${DIM}$ echo "Refactor this React component" | measurably score${RESET}`);
      const rewriteExample = process.platform === "win32"
        ? "Get-Content -Raw -Encoding utf8 prompt.txt | measurably rewrite --action enhance --stdin"
        : "measurably rewrite --action enhance --stdin < prompt.txt";
      console.log(`    ${DIM}$ ${rewriteExample}${RESET}`);
      const nextExample = process.platform === "win32"
        ? "Get-Content -Raw -Encoding utf8 context.json | measurably next --stdin"
        : "measurably next --stdin < context.json";
      console.log(`    ${DIM}$ ${nextExample}${RESET}`);
      console.log(`    ${DIM}$ measurably track claude-code "Implement auth middleware"${RESET}`);
      console.log();
    }
  }
}

main().catch(err => {
  console.error(`${RED}Error: ${err.message}${RESET}`);
  process.exit(1);
});
