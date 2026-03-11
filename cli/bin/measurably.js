#!/usr/bin/env node

/**
 * Measurably CLI — Track AI effectiveness from your terminal
 *
 * Commands:
 *   score <text>    Score a prompt and display the breakdown
 *   score           Score from stdin (pipe-friendly)
 *   track <tool>    Record a scored prompt for a specific tool
 *   login           Authenticate with your Measurably account
 *   status          Show current config and recent stats
 *   help            Show this help message
 */

import { scorePrompt } from "../lib/scoring-engine.js";
import { loadConfig, setToken, getApiUrl } from "../lib/config.js";
import { syncScore } from "../lib/api.js";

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

    case "track": {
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
      console.log(`    ${DIM}$ measurably track claude-code "Implement auth middleware"${RESET}`);
      console.log();
    }
  }
}

main().catch(err => {
  console.error(`${RED}Error: ${err.message}${RESET}`);
  process.exit(1);
});
