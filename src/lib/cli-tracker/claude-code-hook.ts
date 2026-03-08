/**
 * Claude Code Hook Handler
 *
 * This module reads JSON from stdin (provided by Claude Code hooks),
 * scores the user's prompt, and sends metrics to the PromptTrackr backend.
 *
 * Register in ~/.claude/settings.json under hooks.PostToolUse or hooks.Notification:
 *   { "command": "node /path/to/prompt-trackr/dist/cli/claude-code-hook.js" }
 *
 * The hook receives JSON on stdin with fields:
 *   session_id, transcript_path, cwd, tool_name, tool_input, etc.
 */

import * as fs from 'fs';
import { parseTranscript } from './claude-code-parser';
import { scorePrompt, getQuickTip } from '@/lib/scoring';
import type { PromptScore } from '@/lib/scoring';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface HookInput {
  session_id: string;
  transcript_path?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  event?: string;
}

interface ScoredPrompt {
  text: string;
  uuid: string;
  timestamp: string;
  score: PromptScore;
  tip: string;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const CONFIG_PATH = getConfigPath();

function getConfigPath(): string {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  return `${home}/.prompttrackr/config.json`;
}

interface PromptTrackrConfig {
  apiUrl?: string;
  authToken?: string;
}

function loadConfig(): PromptTrackrConfig {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    }
  } catch {
    // Fall through to defaults
  }
  return {};
}

// ---------------------------------------------------------------------------
// Core Logic
// ---------------------------------------------------------------------------

/**
 * Read JSON from stdin (non-blocking).
 */
async function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => {
      resolve(data);
    });

    // Safety timeout: if stdin doesn't close within 5s, use what we have
    setTimeout(() => resolve(data), 5000);
  });
}

/**
 * Score the most recent user prompt from a transcript.
 */
function scoreLatestPrompt(transcriptPath: string): ScoredPrompt | null {
  if (!fs.existsSync(transcriptPath)) return null;

  const session = parseTranscript(transcriptPath);
  if (session.prompts.length === 0) return null;

  // Score the latest (most recent) prompt
  const latest = session.prompts[session.prompts.length - 1];
  const score = scorePrompt(latest.text);
  const tip = getQuickTip(score);

  return {
    text: latest.text,
    uuid: latest.uuid,
    timestamp: latest.timestamp,
    score,
    tip,
  };
}

/**
 * Send scored data to the PromptTrackr API.
 */
async function syncToBackend(
  scoredPrompt: ScoredPrompt,
  sessionId: string,
  config: PromptTrackrConfig
): Promise<boolean> {
  const apiUrl = config.apiUrl || process.env.PROMPTTRACKR_API_URL;
  const authToken = config.authToken || process.env.PROMPTTRACKR_AUTH_TOKEN;

  if (!apiUrl || !authToken) return false;

  try {
    const response = await fetch(`${apiUrl}/api/cli-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        interactions: [
          {
            sessionId,
            tool: 'claude-code',
            promptText: scoredPrompt.text.substring(0, 500), // Truncate for privacy
            promptScore: scoredPrompt.score.overall,
            tokenCount: scoredPrompt.score.estimatedTokens,
            dimensionsJson: {
              specificity: scoredPrompt.score.dimensions.specificity.score,
              contextEngineering: scoredPrompt.score.dimensions.contextEngineering.score,
              taskDecomposition: scoredPrompt.score.dimensions.taskDecomposition.score,
              iterationQuality: scoredPrompt.score.dimensions.iterationQuality.score,
              tokenEfficiency: scoredPrompt.score.dimensions.tokenEfficiency.score,
              outputSpecification: scoredPrompt.score.dimensions.outputSpecification.score,
            },
            timestamp: scoredPrompt.timestamp,
            uuid: scoredPrompt.uuid,
          },
        ],
      }),
    });

    return response.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Main entry point (invoked by Claude Code hook)
// ---------------------------------------------------------------------------

export async function handleHook(): Promise<void> {
  try {
    const raw = await readStdin();
    if (!raw.trim()) return;

    const input: HookInput = JSON.parse(raw);
    const config = loadConfig();

    // We need a transcript path to score prompts
    if (!input.transcript_path) return;

    const scored = scoreLatestPrompt(input.transcript_path);
    if (!scored) return;

    // Attempt to sync to backend (non-blocking, don't fail the hook)
    await syncToBackend(scored, input.session_id, config);
  } catch {
    // Hooks must never throw — Claude Code will treat non-zero exit as an error
    // Silently swallow any issues
  }
}

// Run when invoked directly
if (require.main === module) {
  handleHook().catch(() => process.exit(0));
}
