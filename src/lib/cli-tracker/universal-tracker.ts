import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { ParsedSession, getRecentSessions as getClaudeSessions, findClaudeProjects } from './claude-code-parser';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TrackedTool {
  name: string;
  /** Check if this tool is installed / available on the system */
  detectFn: () => boolean;
  /** Retrieve parsed sessions from this tool */
  getSessionsFn: (days?: number) => ParsedSession[];
}

// ---------------------------------------------------------------------------
// Built-in tool detectors
// ---------------------------------------------------------------------------

const claudeCodeTool: TrackedTool = {
  name: 'claude-code',
  detectFn: () => findClaudeProjects().length > 0,
  getSessionsFn: (days = 7) => getClaudeSessions(days),
};

const codexCliTool: TrackedTool = {
  name: 'codex-cli',
  detectFn: () => {
    // Codex CLI stores sessions in ~/.codex/ or similar
    const codexDir = path.join(os.homedir(), '.codex');
    return fs.existsSync(codexDir);
  },
  getSessionsFn: (days = 7) => {
    // Codex CLI uses OTEL audit logging
    // Look for session files in ~/.codex/sessions/
    const sessionsDir = path.join(os.homedir(), '.codex', 'sessions');
    if (!fs.existsSync(sessionsDir)) return [];

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    const sessions: ParsedSession[] = [];

    try {
      const files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.json'));

      for (const file of files) {
        const filePath = path.join(sessionsDir, file);
        try {
          const stat = fs.statSync(filePath);
          if (stat.mtimeMs < cutoff.getTime()) continue;

          const raw = fs.readFileSync(filePath, 'utf-8');
          const data = JSON.parse(raw);

          // Map Codex session format to ParsedSession
          if (data && typeof data === 'object') {
            const prompts: ParsedSession['prompts'] = [];

            // Codex stores messages in an array
            const messages = data.messages || data.history || [];
            for (const msg of messages) {
              if (msg.role === 'user' && msg.content) {
                const text = typeof msg.content === 'string'
                  ? msg.content
                  : JSON.stringify(msg.content);
                prompts.push({
                  text,
                  timestamp: msg.timestamp || stat.mtime.toISOString(),
                  uuid: msg.id || `codex-${Date.now()}-${Math.random()}`,
                });
              }
            }

            if (prompts.length > 0) {
              sessions.push({
                sessionId: data.id || path.basename(file, '.json'),
                projectPath: data.cwd || '',
                startTime: prompts[0].timestamp,
                endTime: prompts[prompts.length - 1].timestamp,
                prompts,
                promptCount: prompts.length,
                toolsUsed: data.tools_used || [],
              });
            }
          }
        } catch {
          // Skip malformed session files
        }
      }
    } catch {
      // Skip if directory unreadable
    }

    return sessions;
  },
};

const cursorTool: TrackedTool = {
  name: 'cursor',
  detectFn: () => {
    // Cursor stores data in platform-specific locations
    const platform = process.platform;
    let cursorDir: string;
    if (platform === 'darwin') {
      cursorDir = path.join(os.homedir(), 'Library', 'Application Support', 'Cursor');
    } else if (platform === 'win32') {
      cursorDir = path.join(os.homedir(), 'AppData', 'Roaming', 'Cursor');
    } else {
      cursorDir = path.join(os.homedir(), '.config', 'Cursor');
    }
    return fs.existsSync(cursorDir);
  },
  getSessionsFn: () => {
    // Cursor's internal format is not publicly documented.
    // Return empty for now — can be extended when format is known.
    return [];
  },
};

// ---------------------------------------------------------------------------
// UniversalTracker
// ---------------------------------------------------------------------------

export class UniversalTracker {
  tools: TrackedTool[] = [];
  private watchInterval: ReturnType<typeof setInterval> | null = null;
  private lastScanTimestamps: Map<string, number> = new Map();

  constructor() {
    // Register built-in tools
    this.registerTool(claudeCodeTool);
    this.registerTool(codexCliTool);
    this.registerTool(cursorTool);
  }

  /**
   * Register a new tool for tracking.
   */
  registerTool(tool: TrackedTool): void {
    // Avoid duplicates
    if (this.tools.some((t) => t.name === tool.name)) return;
    this.tools.push(tool);
  }

  /**
   * Detect which registered tools are available on this system.
   */
  detectAvailableTools(): TrackedTool[] {
    return this.tools.filter((tool) => {
      try {
        return tool.detectFn();
      } catch {
        return false;
      }
    });
  }

  /**
   * Scan all available tools and return combined sessions.
   */
  scanAll(days: number = 7): ParsedSession[] {
    const available = this.detectAvailableTools();
    const allSessions: ParsedSession[] = [];

    for (const tool of available) {
      try {
        const sessions = tool.getSessionsFn(days);
        allSessions.push(...sessions);
      } catch {
        // Skip tools that fail
      }
    }

    // Sort by start time, newest first
    allSessions.sort(
      (a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime()
    );

    return allSessions;
  }

  /**
   * Start watching for new sessions on a polling interval.
   *
   * @param intervalMs - Polling interval in milliseconds (default 30s)
   * @param onNewSession - Callback when new sessions are found
   */
  startWatching(
    intervalMs: number = 30_000,
    onNewSession?: (sessions: ParsedSession[]) => void
  ): void {
    if (this.watchInterval) return; // Already watching

    // Initial scan to establish baseline
    const initial = this.scanAll(1);
    for (const session of initial) {
      this.lastScanTimestamps.set(session.sessionId, new Date(session.endTime).getTime());
    }

    this.watchInterval = setInterval(() => {
      const current = this.scanAll(1);
      const newSessions: ParsedSession[] = [];

      for (const session of current) {
        const lastSeen = this.lastScanTimestamps.get(session.sessionId) || 0;
        const sessionEnd = new Date(session.endTime).getTime();

        if (sessionEnd > lastSeen) {
          newSessions.push(session);
          this.lastScanTimestamps.set(session.sessionId, sessionEnd);
        }
      }

      if (newSessions.length > 0 && onNewSession) {
        onNewSession(newSessions);
      }
    }, intervalMs);
  }

  /**
   * Stop the polling watcher.
   */
  stopWatching(): void {
    if (this.watchInterval) {
      clearInterval(this.watchInterval);
      this.watchInterval = null;
    }
  }
}
