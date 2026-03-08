/**
 * Auto-configure Claude Code hooks for PromptTrackr.
 *
 * Reads the user's ~/.claude/settings.json (or creates it),
 * adds a PostToolUse hook that sends prompt data to PromptTrackr,
 * and validates the configuration.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ClaudeSettings {
  hooks?: {
    PreToolUse?: HookEntry[];
    PostToolUse?: HookEntry[];
    Notification?: HookEntry[];
    [key: string]: HookEntry[] | undefined;
  };
  [key: string]: unknown;
}

interface HookEntry {
  command: string;
  timeout?: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CLAUDE_SETTINGS_PATH = path.join(os.homedir(), '.claude', 'settings.json');
const HOOK_MARKER = 'prompttrackr'; // Used to identify our hooks

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Install PromptTrackr hooks into Claude Code settings.
 *
 * @param hookScriptPath - Absolute path to the compiled hook handler script
 * @returns Object indicating success and any messages
 */
export function installHooks(hookScriptPath?: string): { success: boolean; message: string } {
  const scriptPath = hookScriptPath || resolveDefaultHookScript();

  if (!scriptPath) {
    return {
      success: false,
      message: 'Could not determine hook script path. Pass it explicitly or ensure the CLI is installed.',
    };
  }

  // Validate the hook script exists
  if (!fs.existsSync(scriptPath)) {
    return {
      success: false,
      message: `Hook script not found at: ${scriptPath}. Run "npm run build" first.`,
    };
  }

  try {
    // Ensure .claude directory exists
    const claudeDir = path.dirname(CLAUDE_SETTINGS_PATH);
    if (!fs.existsSync(claudeDir)) {
      fs.mkdirSync(claudeDir, { recursive: true });
    }

    // Read existing settings or start fresh
    let settings: ClaudeSettings = {};
    if (fs.existsSync(CLAUDE_SETTINGS_PATH)) {
      const raw = fs.readFileSync(CLAUDE_SETTINGS_PATH, 'utf-8');
      settings = JSON.parse(raw);
    }

    // Ensure hooks structure exists
    if (!settings.hooks) settings.hooks = {};
    if (!settings.hooks.PostToolUse) settings.hooks.PostToolUse = [];
    if (!settings.hooks.Notification) settings.hooks.Notification = [];

    const hookCommand = `node "${scriptPath}"`;

    // Check if our hook is already installed
    const alreadyInstalled = settings.hooks.PostToolUse.some(
      (h) => h.command.includes(HOOK_MARKER) || h.command.includes(scriptPath)
    );

    if (alreadyInstalled) {
      return {
        success: true,
        message: 'PromptTrackr hooks are already installed in Claude Code settings.',
      };
    }

    // Add PostToolUse hook for scoring prompts after each tool use
    settings.hooks.PostToolUse.push({
      command: hookCommand,
      timeout: 10000, // 10s timeout to avoid blocking Claude Code
    });

    // Write updated settings
    fs.writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf-8');

    return {
      success: true,
      message: `PromptTrackr hook installed successfully.\nSettings updated: ${CLAUDE_SETTINGS_PATH}\nHook command: ${hookCommand}`,
    };
  } catch (err) {
    return {
      success: false,
      message: `Failed to install hooks: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Remove PromptTrackr hooks from Claude Code settings.
 */
export function uninstallHooks(): { success: boolean; message: string } {
  if (!fs.existsSync(CLAUDE_SETTINGS_PATH)) {
    return { success: true, message: 'No Claude Code settings file found. Nothing to remove.' };
  }

  try {
    const raw = fs.readFileSync(CLAUDE_SETTINGS_PATH, 'utf-8');
    const settings: ClaudeSettings = JSON.parse(raw);

    if (!settings.hooks) {
      return { success: true, message: 'No hooks configured. Nothing to remove.' };
    }

    let removed = 0;

    for (const event of Object.keys(settings.hooks)) {
      const hooks = settings.hooks[event];
      if (!Array.isArray(hooks)) continue;

      const filtered = hooks.filter(
        (h) => !h.command.includes(HOOK_MARKER) && !h.command.includes('prompttrackr')
      );
      removed += hooks.length - filtered.length;
      settings.hooks[event] = filtered;
    }

    fs.writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf-8');

    return {
      success: true,
      message: removed > 0
        ? `Removed ${removed} PromptTrackr hook(s) from Claude Code settings.`
        : 'No PromptTrackr hooks found to remove.',
    };
  } catch (err) {
    return {
      success: false,
      message: `Failed to uninstall hooks: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Validate that hooks are properly configured.
 */
export function validateHooks(): { valid: boolean; issues: string[] } {
  const issues: string[] = [];

  if (!fs.existsSync(CLAUDE_SETTINGS_PATH)) {
    issues.push('Claude Code settings file not found. Run "prompttrackr setup" first.');
    return { valid: false, issues };
  }

  try {
    const raw = fs.readFileSync(CLAUDE_SETTINGS_PATH, 'utf-8');
    const settings: ClaudeSettings = JSON.parse(raw);

    if (!settings.hooks?.PostToolUse) {
      issues.push('No PostToolUse hooks configured.');
      return { valid: false, issues };
    }

    const ourHook = settings.hooks.PostToolUse.find(
      (h) => h.command.includes(HOOK_MARKER) || h.command.includes('prompttrackr')
    );

    if (!ourHook) {
      issues.push('PromptTrackr hook not found in PostToolUse hooks.');
      return { valid: false, issues };
    }

    // Check that the hook script actually exists
    const commandParts = ourHook.command.match(/"([^"]+)"/);
    if (commandParts && commandParts[1]) {
      if (!fs.existsSync(commandParts[1])) {
        issues.push(`Hook script not found: ${commandParts[1]}. Rebuild with "npm run build".`);
      }
    }
  } catch (err) {
    issues.push(`Failed to parse settings: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { valid: issues.length === 0, issues };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resolveDefaultHookScript(): string | null {
  // Try common locations
  const candidates = [
    path.join(__dirname, '..', 'dist', 'cli', 'claude-code-hook.js'),
    path.join(__dirname, 'claude-code-hook.js'),
    path.join(process.cwd(), 'dist', 'cli', 'claude-code-hook.js'),
    path.join(process.cwd(), 'node_modules', 'prompt-trackr', 'dist', 'cli', 'claude-code-hook.js'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  // Fall back to a reasonable default even if it doesn't exist yet
  return path.join(process.cwd(), 'dist', 'cli', 'claude-code-hook.js');
}
