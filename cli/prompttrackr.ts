#!/usr/bin/env node

/**
 * PromptTrackr CLI
 *
 * Usage:
 *   prompttrackr scan     — Scan local Claude Code transcripts and score all prompts
 *   prompttrackr watch    — Watch for new prompts in real-time
 *   prompttrackr sync     — Sync scored data to the cloud
 *   prompttrackr setup    — Configure Claude Code hooks for automatic tracking
 *   prompttrackr status   — Show today's PES score and recent activity
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  findClaudeProjects,
  getRecentSessions,
  watchTranscripts,
  ParsedSession,
} from '../src/lib/cli-tracker/claude-code-parser';
import { UniversalTracker } from '../src/lib/cli-tracker/universal-tracker';
import { scorePrompt, getQuickTip } from '../src/lib/scoring';
import { installHooks, uninstallHooks, validateHooks } from './setup-hooks';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CONFIG_DIR = path.join(os.homedir(), '.prompttrackr');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');
const CACHE_PATH = path.join(CONFIG_DIR, 'scan-cache.json');

interface Config {
  apiUrl?: string;
  authToken?: string;
}

function loadConfig(): Config {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    }
  } catch {
    // Fall through
  }
  return {};
}

function saveConfig(config: Config): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatScore(score: number): string {
  if (score >= 80) return `\x1b[32m${score}\x1b[0m`; // green
  if (score >= 50) return `\x1b[33m${score}\x1b[0m`; // yellow
  return `\x1b[31m${score}\x1b[0m`; // red
}

function truncate(text: string, maxLen: number = 80): string {
  const oneLine = text.replace(/\n/g, ' ').trim();
  if (oneLine.length <= maxLen) return oneLine;
  return oneLine.substring(0, maxLen - 3) + '...';
}

interface ScoredSession {
  session: ParsedSession;
  scores: Array<{
    text: string;
    uuid: string;
    timestamp: string;
    overall: number;
    tip: string;
  }>;
  avgScore: number;
}

function scoreSessions(sessions: ParsedSession[]): ScoredSession[] {
  return sessions.map((session) => {
    const scores = session.prompts.map((prompt) => {
      const result = scorePrompt(prompt.text);
      const tip = getQuickTip(result);
      return {
        text: prompt.text,
        uuid: prompt.uuid,
        timestamp: prompt.timestamp,
        overall: result.overall,
        tip,
      };
    });

    const avgScore =
      scores.length > 0
        ? Math.round(scores.reduce((sum, s) => sum + s.overall, 0) / scores.length)
        : 0;

    return { session, scores, avgScore };
  });
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdScan(args: string[]): Promise<void> {
  const days = parseInt(args[0] || '7', 10);

  console.log(`\nScanning for AI tool sessions from the last ${days} day(s)...\n`);

  const tracker = new UniversalTracker();
  const available = tracker.detectAvailableTools();

  console.log(`Detected tools: ${available.map((t) => t.name).join(', ') || 'none'}\n`);

  const sessions = tracker.scanAll(days);

  if (sessions.length === 0) {
    console.log('No sessions found. Make sure you have used Claude Code or another tracked tool recently.');
    return;
  }

  console.log(`Found ${sessions.length} session(s) with prompts to score.\n`);

  const scored = scoreSessions(sessions);

  for (const { session, scores, avgScore } of scored) {
    console.log(`--- Session: ${session.sessionId.substring(0, 12)}... ---`);
    console.log(`  Project: ${session.projectPath || 'unknown'}`);
    console.log(`  Time: ${session.startTime}`);
    console.log(`  Prompts: ${session.promptCount} | Avg PES: ${formatScore(avgScore)}`);

    for (const s of scores.slice(0, 5)) {
      console.log(`    [${formatScore(s.overall)}] ${truncate(s.text)}`);
    }
    if (scores.length > 5) {
      console.log(`    ... and ${scores.length - 5} more prompts`);
    }
    console.log('');
  }

  // Summary
  const totalPrompts = scored.reduce((sum, s) => sum + s.scores.length, 0);
  const overallAvg =
    totalPrompts > 0
      ? Math.round(scored.reduce((sum, s) => sum + s.scores.reduce((a, b) => a + b.overall, 0), 0) / totalPrompts)
      : 0;

  console.log(`=== Summary ===`);
  console.log(`Total sessions: ${scored.length}`);
  console.log(`Total prompts scored: ${totalPrompts}`);
  console.log(`Overall average PES: ${formatScore(overallAvg)}`);

  // Find weakest area across all prompts
  if (totalPrompts > 0) {
    const allTips = scored.flatMap((s) => s.scores.map((sc) => sc.tip));
    const tipCounts: Record<string, number> = {};
    for (const tip of allTips) {
      tipCounts[tip] = (tipCounts[tip] || 0) + 1;
    }
    const topTip = Object.entries(tipCounts).sort((a, b) => b[1] - a[1])[0];
    if (topTip) {
      console.log(`\nTop improvement area: ${topTip[0]}`);
    }
  }
}

async function cmdWatch(): Promise<void> {
  console.log('\nWatching for new Claude Code prompts...');
  console.log('Press Ctrl+C to stop.\n');

  const cleanup = watchTranscripts((session) => {
    const scored = scoreSessions([session]);
    for (const { session: s, scores } of scored) {
      const latest = scores[scores.length - 1];
      if (latest) {
        console.log(
          `[${new Date().toLocaleTimeString()}] New prompt in ${s.projectPath || s.sessionId.substring(0, 12)}: PES ${formatScore(latest.overall)} — ${truncate(latest.text, 60)}`
        );
        console.log(`  Tip: ${latest.tip}\n`);
      }
    }
  });

  // Keep alive until Ctrl+C
  process.on('SIGINT', () => {
    cleanup();
    console.log('\nStopped watching.');
    process.exit(0);
  });

  // Keep the process running
  await new Promise(() => {});
}

async function cmdSync(): Promise<void> {
  const config = loadConfig();

  if (!config.apiUrl || !config.authToken) {
    console.log('\nSync not configured. Run "prompttrackr setup" first to set your API URL and auth token.');
    console.log('Or set PROMPTTRACKR_API_URL and PROMPTTRACKR_AUTH_TOKEN environment variables.\n');

    const apiUrl = config.apiUrl || process.env.PROMPTTRACKR_API_URL;
    const authToken = config.authToken || process.env.PROMPTTRACKR_AUTH_TOKEN;

    if (!apiUrl || !authToken) return;

    config.apiUrl = apiUrl;
    config.authToken = authToken;
  }

  console.log('\nScanning recent sessions to sync...\n');

  const sessions = getRecentSessions(1); // Last 24 hours
  if (sessions.length === 0) {
    console.log('No recent sessions to sync.');
    return;
  }

  const scored = scoreSessions(sessions);
  let totalSynced = 0;

  for (const { session, scores } of scored) {
    const interactions = scores.map((s) => {
      const fullScore = scorePrompt(s.text);
      return {
        sessionId: session.sessionId,
        tool: 'claude-code',
        promptScore: s.overall,
        tokenCount: fullScore.estimatedTokens,
        dimensionsJson: {
          specificity: fullScore.dimensions.specificity.score,
          contextEngineering: fullScore.dimensions.contextEngineering.score,
          taskDecomposition: fullScore.dimensions.taskDecomposition.score,
          iterationQuality: fullScore.dimensions.iterationQuality.score,
          tokenEfficiency: fullScore.dimensions.tokenEfficiency.score,
          outputSpecification: fullScore.dimensions.outputSpecification.score,
        },
        timestamp: s.timestamp,
        uuid: s.uuid,
      };
    });

    try {
      const response = await fetch(`${config.apiUrl}/api/cli-sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.authToken}`,
        },
        body: JSON.stringify({ interactions }),
      });

      if (response.ok) {
        const result = await response.json();
        totalSynced += result.synced || 0;
        console.log(`  Synced ${result.synced} prompts from session ${session.sessionId.substring(0, 12)}...`);
      } else {
        const errorBody = await response.text();
        console.error(`  Failed to sync session ${session.sessionId.substring(0, 12)}...: ${response.status} ${errorBody}`);
      }
    } catch (err) {
      console.error(`  Network error syncing session: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log(`\nSync complete. ${totalSynced} prompt(s) synced to PromptTrackr.\n`);
}

async function cmdSetup(): Promise<void> {
  console.log('\n=== PromptTrackr Setup ===\n');

  // Step 1: Detect Claude Code
  const projects = findClaudeProjects();
  if (projects.length > 0) {
    console.log(`Found Claude Code with ${projects.length} project(s).`);
  } else {
    console.log('Claude Code not detected (no projects found in ~/.claude/projects/).');
    console.log('Claude Code hooks will be configured but will only activate when Claude Code is used.\n');
  }

  // Step 2: Install hooks
  console.log('\nInstalling Claude Code hooks...');
  const hookResult = installHooks();
  console.log(hookResult.message);

  // Step 3: Create/update config
  const config = loadConfig();
  if (!config.apiUrl) {
    config.apiUrl = process.env.PROMPTTRACKR_API_URL || 'https://prompttrackr.vercel.app';
  }
  if (!config.authToken) {
    config.authToken = process.env.PROMPTTRACKR_AUTH_TOKEN || '';
  }
  saveConfig(config);

  console.log(`\nConfig saved to: ${CONFIG_PATH}`);

  if (!config.authToken) {
    console.log('\nNote: No auth token configured. To enable cloud sync:');
    console.log('  1. Log into PromptTrackr and get your API token from Settings');
    console.log(`  2. Add it to ${CONFIG_PATH} under "authToken"`);
    console.log('  Or set the PROMPTTRACKR_AUTH_TOKEN environment variable.');
  }

  // Step 4: Validate
  console.log('\nValidating configuration...');
  const validation = validateHooks();
  if (validation.valid) {
    console.log('All checks passed.\n');
  } else {
    console.log('Issues found:');
    for (const issue of validation.issues) {
      console.log(`  - ${issue}`);
    }
    console.log('');
  }

  console.log('Setup complete. PromptTrackr will now score your prompts automatically.\n');
  console.log('Try these commands:');
  console.log('  prompttrackr scan    — Score recent prompts');
  console.log('  prompttrackr watch   — Watch for new prompts in real-time');
  console.log('  prompttrackr status  — See your current PES score');
  console.log('  prompttrackr sync    — Sync scores to the cloud\n');
}

async function cmdStatus(): Promise<void> {
  console.log('\n=== PromptTrackr Status ===\n');

  // Detect available tools
  const tracker = new UniversalTracker();
  const available = tracker.detectAvailableTools();
  console.log(`Tracked tools: ${available.map((t) => t.name).join(', ') || 'none detected'}`);

  // Hook status
  const hookStatus = validateHooks();
  console.log(`Claude Code hooks: ${hookStatus.valid ? 'installed' : 'not configured'}`);

  // Config status
  const config = loadConfig();
  console.log(`Cloud sync: ${config.authToken ? 'configured' : 'not configured'}`);

  // Today's stats
  console.log('\n--- Today\'s Activity ---\n');

  const todaySessions = getRecentSessions(1);

  if (todaySessions.length === 0) {
    console.log('No AI tool activity detected today.');
    return;
  }

  const scored = scoreSessions(todaySessions);
  const totalPrompts = scored.reduce((sum, s) => sum + s.scores.length, 0);
  const overallAvg =
    totalPrompts > 0
      ? Math.round(scored.reduce((sum, s) => sum + s.scores.reduce((a, b) => a + b.overall, 0), 0) / totalPrompts)
      : 0;

  console.log(`Sessions: ${scored.length}`);
  console.log(`Prompts scored: ${totalPrompts}`);
  console.log(`Average PES: ${formatScore(overallAvg)}`);

  // Recent prompts
  const recentScores = scored
    .flatMap((s) => s.scores)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 5);

  if (recentScores.length > 0) {
    console.log('\nRecent prompts:');
    for (const s of recentScores) {
      const time = new Date(s.timestamp).toLocaleTimeString();
      console.log(`  [${time}] PES ${formatScore(s.overall)} — ${truncate(s.text, 60)}`);
    }
  }

  // Top tip
  if (recentScores.length > 0) {
    const tips = recentScores.map((s) => s.tip).filter(Boolean);
    if (tips.length > 0) {
      console.log(`\nQuick tip: ${tips[0]}`);
    }
  }

  console.log('');
}

function showHelp(): void {
  console.log(`
PromptTrackr CLI — Track and score your AI prompts

Usage: prompttrackr <command> [options]

Commands:
  scan [days]    Scan local transcripts and score prompts (default: 7 days)
  watch          Watch for new prompts in real-time
  sync           Sync scored data to PromptTrackr cloud
  setup          Configure Claude Code hooks for automatic tracking
  status         Show today's PES score and recent activity
  help           Show this help message

Configuration:
  Config file: ~/.prompttrackr/config.json
  Environment variables:
    PROMPTTRACKR_API_URL     — API endpoint URL
    PROMPTTRACKR_AUTH_TOKEN   — Authentication token for cloud sync
`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0]?.toLowerCase();

  switch (command) {
    case 'scan':
      await cmdScan(args.slice(1));
      break;
    case 'watch':
      await cmdWatch();
      break;
    case 'sync':
      await cmdSync();
      break;
    case 'setup':
      await cmdSetup();
      break;
    case 'status':
      await cmdStatus();
      break;
    case 'help':
    case '--help':
    case '-h':
      showHelp();
      break;
    default:
      if (command) {
        console.error(`Unknown command: ${command}\n`);
      }
      showHelp();
      process.exit(command ? 1 : 0);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
