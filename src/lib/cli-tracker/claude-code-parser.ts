import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ClaudeCodeMessage {
  type: string;
  message: {
    role: 'user' | 'assistant' | 'system';
    content: string | Array<{ type: string; text?: string }>;
  };
  uuid: string;
  parentUuid: string;
  sessionId: string;
  timestamp: string;
  cwd?: string;
  gitBranch?: string;
}

export interface ParsedSession {
  sessionId: string;
  projectPath: string;
  startTime: string;
  endTime: string;
  prompts: Array<{
    text: string;
    timestamp: string;
    uuid: string;
  }>;
  promptCount: number;
  toolsUsed: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Extract text content from a Claude Code message content field.
 * Content can be a plain string or an array of content blocks.
 */
function extractText(content: string | Array<{ type: string; text?: string }>): string {
  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    return content
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text!)
      .join('\n');
  }

  return '';
}

/**
 * Safely parse a single JSONL line, returning null on failure.
 */
function parseLine(line: string): ClaudeCodeMessage | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);
    // Minimal shape validation
    if (parsed && typeof parsed === 'object' && parsed.uuid) {
      return parsed as ClaudeCodeMessage;
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse a single JSONL transcript file and extract user prompts.
 */
export function parseTranscript(filePath: string): ParsedSession {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const lines = raw.split('\n');

  const messages: ClaudeCodeMessage[] = [];
  for (const line of lines) {
    const msg = parseLine(line);
    if (msg) messages.push(msg);
  }

  // Extract user prompts
  const prompts: ParsedSession['prompts'] = [];
  const toolsUsed = new Set<string>();
  let sessionId = '';
  let startTime = '';
  let endTime = '';

  for (const msg of messages) {
    // Track session metadata
    if (!sessionId && msg.sessionId) sessionId = msg.sessionId;

    if (msg.timestamp) {
      if (!startTime || msg.timestamp < startTime) startTime = msg.timestamp;
      if (!endTime || msg.timestamp > endTime) endTime = msg.timestamp;
    }

    // Collect user prompts
    if (msg.message?.role === 'user') {
      const text = extractText(msg.message.content);
      if (text.trim()) {
        prompts.push({
          text: text.trim(),
          timestamp: msg.timestamp || new Date().toISOString(),
          uuid: msg.uuid,
        });
      }
    }

    // Track tool usage from assistant messages
    if (msg.type === 'tool_use' || msg.type === 'tool_result') {
      // The type field itself indicates tool usage; also check content blocks
      toolsUsed.add(msg.type);
    }

    // Check content blocks for tool_use type
    if (msg.message?.role === 'assistant' && Array.isArray(msg.message.content)) {
      for (const block of msg.message.content) {
        if (block.type === 'tool_use') {
          toolsUsed.add((block as Record<string, unknown>).name as string || 'unknown_tool');
        }
      }
    }
  }

  // Derive project path from file location
  // Transcript files live under ~/.claude/projects/<encoded-project-path>/
  const projectPath = deriveProjectPath(filePath);

  return {
    sessionId: sessionId || path.basename(filePath, '.jsonl'),
    projectPath,
    startTime: startTime || new Date().toISOString(),
    endTime: endTime || new Date().toISOString(),
    prompts,
    promptCount: prompts.length,
    toolsUsed: Array.from(toolsUsed),
  };
}

/**
 * Derive the project path from a transcript file's location.
 * Transcript files are stored at ~/.claude/projects/<encoded-path>/<session>.jsonl
 */
function deriveProjectPath(filePath: string): string {
  const claudeProjectsDir = path.join(os.homedir(), '.claude', 'projects');
  const relativePath = path.relative(claudeProjectsDir, filePath);
  const parts = relativePath.split(path.sep);

  if (parts.length >= 2) {
    // The first directory segment is the encoded project path
    // It uses URL-style encoding with dashes or similar
    return decodeURIComponent(parts[0].replace(/-/g, '/'));
  }

  return path.dirname(filePath);
}

/**
 * Find all Claude Code project directories under ~/.claude/projects/.
 */
export function findClaudeProjects(): string[] {
  const projectsDir = path.join(os.homedir(), '.claude', 'projects');

  if (!fs.existsSync(projectsDir)) return [];

  try {
    const entries = fs.readdirSync(projectsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(projectsDir, entry.name));
  } catch {
    return [];
  }
}

/**
 * Find all JSONL transcript files within a project directory.
 */
function findTranscriptFiles(projectDir: string): string[] {
  const files: string[] = [];

  try {
    const entries = fs.readdirSync(projectDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(projectDir, entry.name);
      if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        files.push(fullPath);
      } else if (entry.isDirectory()) {
        // Recurse one level for session subdirectories
        try {
          const subEntries = fs.readdirSync(fullPath, { withFileTypes: true });
          for (const sub of subEntries) {
            if (sub.isFile() && sub.name.endsWith('.jsonl')) {
              files.push(path.join(fullPath, sub.name));
            }
          }
        } catch {
          // Skip unreadable subdirectories
        }
      }
    }
  } catch {
    // Skip unreadable directories
  }

  return files;
}

/**
 * Get recent sessions across all Claude Code projects.
 *
 * @param days - How many days back to look (default 7)
 */
export function getRecentSessions(days: number = 7): ParsedSession[] {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffMs = cutoff.getTime();

  const projects = findClaudeProjects();
  const sessions: ParsedSession[] = [];

  for (const projectDir of projects) {
    const transcriptFiles = findTranscriptFiles(projectDir);

    for (const filePath of transcriptFiles) {
      try {
        // Quick date check using file modification time before full parse
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs < cutoffMs) continue;

        const session = parseTranscript(filePath);
        if (session.promptCount > 0) {
          sessions.push(session);
        }
      } catch {
        // Skip files that fail to parse
      }
    }
  }

  // Sort by start time, newest first
  sessions.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());

  return sessions;
}

/**
 * Watch for new or changed transcript files and invoke a callback with parsed sessions.
 * Returns a cleanup function that stops watching.
 */
export function watchTranscripts(callback: (session: ParsedSession) => void): () => void {
  const watchers: fs.FSWatcher[] = [];
  const projects = findClaudeProjects();

  for (const projectDir of projects) {
    try {
      const watcher = fs.watch(projectDir, { recursive: true }, (eventType, filename) => {
        if (!filename || !filename.endsWith('.jsonl')) return;

        const filePath = path.join(projectDir, filename);
        try {
          if (!fs.existsSync(filePath)) return;
          const session = parseTranscript(filePath);
          if (session.promptCount > 0) {
            callback(session);
          }
        } catch {
          // Skip files that fail to parse during watch
        }
      });

      watchers.push(watcher);
    } catch {
      // Skip directories that can't be watched
    }
  }

  // Return cleanup function
  return () => {
    for (const watcher of watchers) {
      watcher.close();
    }
  };
}
