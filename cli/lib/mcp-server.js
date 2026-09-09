import { Server } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";

import { scorePrompt } from "./scoring-engine.js";
import {
  MAX_PROMPT_BYTES,
  PROMPT_ACTIONS,
  transformPromptLocally,
} from "./prompt-actions.js";
import {
  MAX_NEXT_CONTEXT_BYTES,
  NEXT_PROMPT_REASON_IDS,
  parseNextPromptContext,
  suggestNextPrompt,
} from "./prompt-intelligence.js";
import { CLI_VERSION } from "./package-metadata.js";

const MAX_MESSAGE_BYTES = 131_072;
const encoder = new TextEncoder();
const UNSAFE_CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const stringSchema = (maxLength) => ({ type: "string", minLength: 1, maxLength });
const scoreOutputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["schema_version", "overall", "dimensions", "prompt_length", "estimated_tokens"],
  properties: {
    schema_version: { const: "prompt-score.1" },
    overall: { type: "integer", minimum: 0, maximum: 100 },
    dimensions: {
      type: "object",
      additionalProperties: false,
      required: ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"],
      properties: Object.fromEntries(
        ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"]
          .map((name) => [name, { type: "integer", minimum: 0, maximum: 100 }]),
      ),
    },
    prompt_length: { type: "integer", minimum: 0, maximum: 10_000 },
    estimated_tokens: { type: "integer", minimum: 0 },
  },
};
const rewriteOutputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["schema_version", "tier", "action", "prompt", "changed", "notices"],
  properties: {
    schema_version: { const: "prompt-transformation.1" },
    tier: { const: "rules" },
    action: { type: "string", enum: [...PROMPT_ACTIONS] },
    prompt: stringSchema(10_000),
    changed: { type: "boolean" },
    notices: {
      type: "array",
      minItems: 2,
      maxItems: 3,
      items: { type: "string", minLength: 1, maxLength: 200 },
    },
  },
};
const nextPromptOutputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["schema_version", "prompt", "reason_id"],
  properties: {
    schema_version: { const: "next-suggestion.1" },
    prompt: stringSchema(512),
    reason_id: { type: "string", enum: [...NEXT_PROMPT_REASON_IDS] },
  },
};

export const MCP_TOOLS = Object.freeze([
  {
    name: "score_prompt",
    description: "Score one explicitly supplied prompt with Measurably's deterministic local rules. Nothing is stored or sent over the network.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt"],
      properties: { prompt: stringSchema(10_000) },
    },
    outputSchema: scoreOutputSchema,
    annotations: TOOL_ANNOTATIONS,
  },
  {
    name: "rewrite_prompt",
    description: "Rewrite one explicitly supplied prompt with deterministic local rules. Returns the rewritten prompt to the MCP host; nothing is stored or sent over the network.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt", "action"],
      properties: {
        prompt: stringSchema(10_000),
        action: { type: "string", enum: [...PROMPT_ACTIONS] },
      },
    },
    outputSchema: rewriteOutputSchema,
    annotations: TOOL_ANNOTATIONS,
  },
  {
    name: "suggest_next_prompt",
    description: "Choose a deterministic next prompt from two to eight explicitly supplied alternating turns. Nothing is stored or sent over the network.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["turns"],
      properties: {
        turns: {
          type: "array",
          minItems: 2,
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["role", "content"],
            properties: {
              role: { type: "string", enum: ["user", "assistant"] },
              content: stringSchema(49_152),
            },
          },
        },
      },
    },
    outputSchema: nextPromptOutputSchema,
    annotations: TOOL_ANNOTATIONS,
  },
]);

function byteLength(value) {
  return encoder.encode(value).byteLength;
}

function hasExactKeys(value, expected) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return keys.length === sorted.length && keys.every((key, index) => key === sorted[index]);
}

function requirePromptArguments(value, extraKeys = []) {
  if (!hasExactKeys(value, ["prompt", ...extraKeys])) throw new Error("invalid_input");
  if (typeof value.prompt !== "string") throw new Error("invalid_input");
  if (byteLength(value.prompt) > MAX_PROMPT_BYTES) throw new Error("payload_too_large");
  const normalizedPrompt = value.prompt.replace(/\r\n/gu, "\n");
  if (!normalizedPrompt.trim()) throw new Error("prompt_empty");
  if (UNSAFE_CONTROL_RE.test(normalizedPrompt)) throw new Error("unsafe_control_character");
  return normalizedPrompt;
}

function contentResult(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

function errorResult(error) {
  const message = error instanceof Error ? error.message : "invalid_input";
  const allowed = new Set(["invalid_input", "payload_too_large", "prompt_empty", "unsafe_control_character", "unknown_tool"]);
  const code = allowed.has(message) ? message : "invalid_input";
  return {
    content: [{ type: "text", text: `measurably_mcp_error: ${code}` }],
    isError: true,
  };
}

function runTool(name, value) {
  try {
    if (name === "score_prompt") {
      const prompt = requirePromptArguments(value);
      const score = scorePrompt(prompt);
      return contentResult({
        schema_version: "prompt-score.1",
        overall: score.overall,
        dimensions: score.dimensions,
        prompt_length: score.promptLength,
        estimated_tokens: score.estimatedTokens,
      });
    }
    if (name === "rewrite_prompt") {
      const prompt = requirePromptArguments(value, ["action"]);
      if (!PROMPT_ACTIONS.includes(value.action)) throw new Error("invalid_input");
      return contentResult(transformPromptLocally(prompt, value.action));
    }
    if (name === "suggest_next_prompt") {
      if (!hasExactKeys(value, ["turns"])) throw new Error("invalid_input");
      const context = { schema_version: "next-context.1", turns: value.turns };
      if (byteLength(JSON.stringify(context)) > MAX_NEXT_CONTEXT_BYTES) {
        throw new Error("payload_too_large");
      }
      const parsed = parseNextPromptContext(context);
      const normalized = {
        ...parsed,
        turns: parsed.turns.map((turn) => ({
          ...turn,
          content: turn.content.replace(/\r\n/gu, "\n"),
        })),
      };
      if (normalized.turns.some((turn) => UNSAFE_CONTROL_RE.test(turn.content))) {
        throw new Error("unsafe_control_character");
      }
      return contentResult(suggestNextPrompt(normalized));
    }
    return errorResult(new Error("unknown_tool"));
  } catch (error) {
    return errorResult(error);
  }
}

export function createMcpServer() {
  const server = new Server(
    { name: "measurably", version: CLI_VERSION },
    {
      capabilities: { tools: {} },
      instructions: "Measurably provides explicit, deterministic local prompt scoring, rewriting, and next-prompt suggestions. Call tools only when requested or directly useful. The server does not persist content, access history, mutate configuration, call models, or use the network. Rewritten and suggested prompt text is returned only to this MCP host.",
    },
  );
  server.setRequestHandler("tools/list", () => ({ tools: MCP_TOOLS }));
  server.setRequestHandler("tools/call", (request) => runTool(request.params.name, request.params.arguments));
  return server;
}

export async function runMcpServer() {
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: MAX_MESSAGE_BYTES,
  });
  serveStdio(() => createMcpServer(), {
    legacy: "serve",
    transport,
    onerror: () => {
      process.stderr.write("measurably_mcp_error: transport_error\n");
    },
  });
}
