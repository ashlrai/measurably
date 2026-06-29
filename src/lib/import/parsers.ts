/**
 * Parsers for bulk prompt import.
 *
 * Supports four formats:
 *   1. JSON array: { prompt, timestamp?, tool?, metadata? }[]
 *   2. CSV:        header row "prompt,timestamp,tool"
 *   3. ChatGPT export: conversations.json from data export zip
 *   4. Claude Code session transcript: JSONL or JSON array of turn objects
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ImportedPrompt {
  prompt: string;
  /** ISO timestamp string, or null when not available */
  timestamp: string | null;
  /** Normalised tool name (e.g. "chatgpt", "claude") */
  tool: string | null;
  /** Freeform metadata bag */
  metadata: Record<string, unknown> | null;
}

export interface ParseResult {
  prompts: ImportedPrompt[];
  /** Number of rows silently skipped (blank / unparseable) */
  skippedCount: number;
  /** Warnings the caller may surface to the user */
  warnings: string[];
}

export type ImportFormat = "json" | "csv" | "chatgpt" | "claude";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ALLOWED_TOOLS = new Set([
  "chatgpt", "claude", "gemini", "grok", "deepseek",
  "perplexity", "github-copilot", "microsoft-copilot",
  "openai-codex", "other",
]);

/** Max prompt text accepted per row (mirror API constant) */
export const MAX_PROMPT_LEN = 10_000;

// ---------------------------------------------------------------------------
// Format detection
// ---------------------------------------------------------------------------

/**
 * Heuristically detect the import format from raw text content.
 * Callers may override with an explicit format parameter.
 */
export function detectFormat(raw: string): ImportFormat {
  const trimmed = raw.trimStart();

  // ChatGPT export: JSON array whose first object has a "conversation_id" field
  // or an outer object with "conversations" key
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      // ChatGPT: array of conversation objects with mapping/title fields
      if (Array.isArray(parsed)) {
        const first = parsed[0];
        if (first && typeof first === "object" && "mapping" in first) {
          return "chatgpt";
        }
        // Claude session: array of objects with "role" and "content"
        if (first && typeof first === "object" && "role" in first) {
          return "claude";
        }
        // JSON prompt array: objects with a "prompt" key
        if (first && typeof first === "object" && "prompt" in first) {
          return "json";
        }
      }
      // Outer object with "conversations" key (ChatGPT style)
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        "conversations" in parsed
      ) {
        return "chatgpt";
      }
    } catch {
      // Fall through to CSV
    }
  }

  // CSV: first non-empty line contains comma-separated headers
  const firstLine = trimmed.split("\n")[0]?.trim() ?? "";
  if (firstLine.toLowerCase().includes("prompt") && firstLine.includes(",")) {
    return "csv";
  }

  // JSONL (Claude Code transcript lines)
  const lines = trimmed.split("\n").filter((l) => l.trim());
  if (lines.length > 0) {
    try {
      const parsed = JSON.parse(lines[0]);
      if (parsed && typeof parsed === "object" && ("role" in parsed || "type" in parsed)) {
        return "claude";
      }
    } catch {
      // Not JSONL
    }
  }

  // Default fallback
  return "json";
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function normaliseTimestamp(raw: unknown): string | null {
  if (!raw || typeof raw !== "string") return null;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return null;
  return d.toISOString();
}

function normaliseTool(raw: unknown): string | null {
  if (!raw || typeof raw !== "string") return null;
  const lower = raw.toLowerCase().trim();
  if (ALLOWED_TOOLS.has(lower)) return lower;
  // Partial match heuristics
  if (lower.includes("chat") || lower.includes("gpt") || lower.includes("openai")) return "chatgpt";
  if (lower.includes("claude") || lower.includes("anthropic")) return "claude";
  if (lower.includes("gemini") || lower.includes("bard") || lower.includes("google")) return "gemini";
  if (lower.includes("copilot") && lower.includes("github")) return "github-copilot";
  if (lower.includes("copilot")) return "microsoft-copilot";
  if (lower.includes("grok")) return "grok";
  if (lower.includes("deep") || lower.includes("seek")) return "deepseek";
  if (lower.includes("perplexity")) return "perplexity";
  if (lower.includes("codex")) return "openai-codex";
  return "other";
}

function extractMetadata(obj: Record<string, unknown>): Record<string, unknown> | null {
  const metadata: Record<string, unknown> = {};
  if (obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)) {
    Object.assign(metadata, obj.metadata as Record<string, unknown>);
  }
  // Lift tags / categories if present at top level
  if (Array.isArray(obj.tags)) metadata.tags = obj.tags;
  if (Array.isArray(obj.categories)) metadata.categories = obj.categories;
  if (typeof obj.source === "string") metadata.source = obj.source;
  return Object.keys(metadata).length > 0 ? metadata : null;
}

// ---------------------------------------------------------------------------
// Parser 1: JSON array
// ---------------------------------------------------------------------------

/**
 * Parse a JSON array of prompt objects.
 * Expected shape: { prompt: string, timestamp?: string, tool?: string, metadata?: object }[]
 */
export function parseJson(raw: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`Invalid JSON: ${(e as Error).message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error("JSON input must be an array of prompt objects");
  }

  const prompts: ImportedPrompt[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;

  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") {
      skippedCount++;
      warnings.push(`Row ${i}: not an object — skipped`);
      continue;
    }

    const promptText = item.prompt ?? item.text ?? item.content ?? item.message;
    if (typeof promptText !== "string" || promptText.trim().length < 2) {
      skippedCount++;
      continue;
    }

    const text = promptText.trim().slice(0, MAX_PROMPT_LEN);

    prompts.push({
      prompt: text,
      timestamp: normaliseTimestamp(item.timestamp ?? item.created_at ?? item.date),
      tool: normaliseTool(item.tool ?? item.source ?? item.model),
      metadata: extractMetadata(item),
    });
  }

  return { prompts, skippedCount, warnings };
}

// ---------------------------------------------------------------------------
// Parser 2: CSV
// ---------------------------------------------------------------------------

/**
 * Split a CSV line respecting RFC 4180 double-quote escaping.
 */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        // Peek ahead for escaped quote ""
        if (line[i + 1] === '"') {
          current += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        current += ch;
        i++;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
        i++;
      } else if (ch === ",") {
        fields.push(current);
        current = "";
        i++;
      } else {
        current += ch;
        i++;
      }
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Parse CSV input with a header row.
 * Required column: prompt (case-insensitive)
 * Optional columns: timestamp, tool, tags, categories, source
 */
export function parseCsv(raw: string): ParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 1) {
    throw new Error("CSV input is empty");
  }

  // Parse header
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const promptIdx = headers.indexOf("prompt");
  if (promptIdx === -1) {
    throw new Error('CSV must have a "prompt" column');
  }

  const timestampIdx = headers.indexOf("timestamp");
  const toolIdx = headers.indexOf("tool");
  const tagsIdx = headers.indexOf("tags");
  const categoriesIdx = headers.indexOf("categories");
  const sourceIdx = headers.indexOf("source");

  const prompts: ImportedPrompt[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const fields = splitCsvLine(lines[i]);
    const promptText = fields[promptIdx]?.trim() ?? "";

    if (!promptText) {
      skippedCount++;
      continue;
    }

    const metadata: Record<string, unknown> = {};
    if (tagsIdx !== -1) {
      const tagsRaw = fields[tagsIdx]?.trim();
      if (tagsRaw) {
        metadata.tags = tagsRaw.split(";").map((t) => t.trim()).filter(Boolean);
      }
    }
    if (categoriesIdx !== -1) {
      const catRaw = fields[categoriesIdx]?.trim();
      if (catRaw) {
        metadata.categories = catRaw.split(";").map((c) => c.trim()).filter(Boolean);
      }
    }
    if (sourceIdx !== -1 && fields[sourceIdx]?.trim()) {
      metadata.source = fields[sourceIdx].trim();
    }

    prompts.push({
      prompt: promptText.slice(0, MAX_PROMPT_LEN),
      timestamp: timestampIdx !== -1 ? normaliseTimestamp(fields[timestampIdx]) : null,
      tool: toolIdx !== -1 ? normaliseTool(fields[toolIdx]) : null,
      metadata: Object.keys(metadata).length > 0 ? metadata : null,
    });
  }

  if (warnings.length === 0 && skippedCount > 0) {
    warnings.push(`${skippedCount} row(s) with empty prompt skipped`);
  }

  return { prompts, skippedCount, warnings };
}

// ---------------------------------------------------------------------------
// Parser 3: ChatGPT export (conversations.json)
// ---------------------------------------------------------------------------

/**
 * Extract human messages from a ChatGPT conversations.json export.
 *
 * ChatGPT export format:
 *   Array of Conversation objects, each with:
 *   - title: string
 *   - create_time: number (Unix seconds)
 *   - mapping: Record<id, { message: { author: { role }, content: { parts }, create_time } }>
 */
export function parseChatGptExport(raw: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`Invalid JSON in ChatGPT export: ${(e as Error).message}`);
  }

  // Support both the raw array and an outer { conversations: [...] } wrapper
  let conversations: unknown[];
  if (Array.isArray(parsed)) {
    conversations = parsed;
  } else if (
    parsed &&
    typeof parsed === "object" &&
    "conversations" in (parsed as Record<string, unknown>)
  ) {
    const conv = (parsed as Record<string, unknown>).conversations;
    if (!Array.isArray(conv)) throw new Error("conversations field is not an array");
    conversations = conv;
  } else {
    throw new Error("ChatGPT export must be an array of conversation objects");
  }

  const prompts: ImportedPrompt[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;

  for (const conv of conversations) {
    if (!conv || typeof conv !== "object") continue;
    const conversation = conv as Record<string, unknown>;
    const title = typeof conversation.title === "string" ? conversation.title : null;
    const mapping = conversation.mapping as Record<string, unknown> | undefined;

    if (!mapping) {
      skippedCount++;
      continue;
    }

    for (const nodeId of Object.keys(mapping)) {
      const node = mapping[nodeId] as Record<string, unknown> | null;
      if (!node) continue;
      const message = node.message as Record<string, unknown> | null;
      if (!message) continue;

      const author = message.author as Record<string, unknown> | null;
      if (!author || author.role !== "user") continue;

      const content = message.content as Record<string, unknown> | null;
      if (!content) continue;

      // Parts is an array — join text parts
      const parts = content.parts;
      let text = "";
      if (Array.isArray(parts)) {
        text = parts
          .map((p) => (typeof p === "string" ? p : ""))
          .join("")
          .trim();
      } else if (typeof content.text === "string") {
        text = content.text.trim();
      }

      if (!text || text.length < 1) {
        skippedCount++;
        continue;
      }

      // Timestamp: prefer message create_time (Unix seconds), fall back to conversation
      const rawTs =
        typeof message.create_time === "number"
          ? message.create_time
          : typeof conversation.create_time === "number"
          ? conversation.create_time
          : null;

      const timestamp = rawTs !== null ? new Date(rawTs * 1000).toISOString() : null;

      const metadata: Record<string, unknown> = { source: "chatgpt_export" };
      if (title) metadata.conversation_title = title;

      prompts.push({
        prompt: text.slice(0, MAX_PROMPT_LEN),
        timestamp,
        tool: "chatgpt",
        metadata,
      });
    }
  }

  if (prompts.length === 0 && conversations.length > 0) {
    warnings.push("No user messages found in ChatGPT export — ensure the file is conversations.json");
  }

  return { prompts, skippedCount, warnings };
}

// ---------------------------------------------------------------------------
// Parser 4: Claude Code session transcript
// ---------------------------------------------------------------------------

/**
 * Extract user-authored prompts from a Claude Code session transcript.
 *
 * Supports two sub-formats:
 *   a) JSON array of turn objects: [{ role: "user"|"assistant", content: string|array }]
 *   b) JSONL (one JSON object per line)
 *
 * Also handles the nested messages array format used in some transcript exports.
 */
export function parseClaudeTranscript(raw: string): ParseResult {
  const prompts: ImportedPrompt[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;

  // Try JSON array first
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    let parsed: unknown[];
    try {
      parsed = JSON.parse(trimmed) as unknown[];
    } catch (e) {
      throw new Error(`Invalid JSON in Claude transcript: ${(e as Error).message}`);
    }
    return extractClaudeTurns(parsed, prompts, warnings, skippedCount);
  }

  // JSONL fallback
  const lines = trimmed.split("\n").filter((l) => l.trim());
  if (lines.length === 0) {
    throw new Error("Claude transcript is empty");
  }

  const objects: unknown[] = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      objects.push(JSON.parse(lines[i]));
    } catch {
      warnings.push(`Line ${i + 1}: invalid JSON — skipped`);
      skippedCount++;
    }
  }

  return extractClaudeTurns(objects, prompts, warnings, skippedCount);
}

function extractClaudeTurns(
  objects: unknown[],
  prompts: ImportedPrompt[],
  warnings: string[],
  skippedCount: number
): ParseResult {
  for (const obj of objects) {
    if (!obj || typeof obj !== "object") {
      skippedCount++;
      continue;
    }

    const turn = obj as Record<string, unknown>;

    // Support nested "messages" array (session-level wrapper)
    if (Array.isArray(turn.messages)) {
      const nested = extractClaudeTurns(turn.messages, [], warnings, 0);
      prompts.push(...nested.prompts);
      skippedCount += nested.skippedCount;
      continue;
    }

    const role = turn.role ?? turn.type;
    if (role !== "user" && role !== "human") continue;

    const rawContent = turn.content ?? turn.text ?? turn.message;
    let text = "";

    if (typeof rawContent === "string") {
      text = rawContent.trim();
    } else if (Array.isArray(rawContent)) {
      // Array of content blocks: { type: "text", text: "..." }
      text = rawContent
        .map((block) => {
          if (typeof block === "string") return block;
          if (block && typeof block === "object") {
            const b = block as Record<string, unknown>;
            return typeof b.text === "string" ? b.text : "";
          }
          return "";
        })
        .join("")
        .trim();
    }

    if (!text || text.length < 1) {
      skippedCount++;
      continue;
    }

    // Timestamp: prefer turn-level, fall back to session start_time
    const rawTs = turn.timestamp ?? turn.created_at ?? turn.time;
    const timestamp = normaliseTimestamp(rawTs);

    const metadata: Record<string, unknown> = { source: "claude_transcript" };
    if (typeof turn.session_id === "string") metadata.session_id = turn.session_id;
    if (typeof turn.model === "string") metadata.model = turn.model;

    prompts.push({
      prompt: text.slice(0, MAX_PROMPT_LEN),
      timestamp,
      tool: "claude",
      metadata,
    });
  }

  return { prompts, skippedCount, warnings };
}

// ---------------------------------------------------------------------------
// Duplicate detection
// ---------------------------------------------------------------------------

/**
 * Returns indices of duplicate prompts (case-insensitive, whitespace-normalised).
 * Only the first occurrence is kept; subsequent duplicates are flagged.
 */
export function detectDuplicates(prompts: ImportedPrompt[]): number[] {
  const seen = new Set<string>();
  const duplicateIndices: number[] = [];

  for (let i = 0; i < prompts.length; i++) {
    const key = prompts[i].prompt.toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(key)) {
      duplicateIndices.push(i);
    } else {
      seen.add(key);
    }
  }

  return duplicateIndices;
}

// ---------------------------------------------------------------------------
// Main dispatcher
// ---------------------------------------------------------------------------

/**
 * Parse raw import content in any supported format.
 * Throws if the content is fundamentally unparseable.
 */
export function parseImport(
  raw: string,
  format: ImportFormat = detectFormat(raw)
): ParseResult & { format: ImportFormat } {
  let result: ParseResult;

  switch (format) {
    case "json":
      result = parseJson(raw);
      break;
    case "csv":
      result = parseCsv(raw);
      break;
    case "chatgpt":
      result = parseChatGptExport(raw);
      break;
    case "claude":
      result = parseClaudeTranscript(raw);
      break;
    default: {
      const _exhaustive: never = format;
      throw new Error(`Unknown format: ${_exhaustive}`);
    }
  }

  return { ...result, format };
}
