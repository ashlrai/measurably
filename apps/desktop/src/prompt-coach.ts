import {
  MAX_PROMPT_BYTES,
  PROMPT_ACTION_DEFINITIONS,
  transformPromptLocally,
} from "../../../src/lib/prompt-intelligence/rules-runtime";
import {
  MAX_NEXT_ASSISTANT_TURN_BYTES,
  parseNextPromptContext,
  suggestNextPrompt,
} from "../../../src/lib/prompt-intelligence/next-runtime";
import { scorePrompt } from "../../../src/lib/scoring/engine";
import type { DimensionKey } from "../../../src/lib/scoring/types";

export type PromptAction = "enhance" | "polish" | "formalize" | "shorten" | "structure";

export const promptActions = PROMPT_ACTION_DEFINITIONS as ReadonlyArray<{
  id: PromptAction;
  label: string;
  description: string;
}>;

export const promptByteLimit = MAX_PROMPT_BYTES;
export const assistantResponseByteLimit = MAX_NEXT_ASSISTANT_TURN_BYTES;

export type OwnedPromptAssessment = {
  overall: number;
  estimatedTokens: number;
  dimensions: Array<{
    id: DimensionKey;
    name: string;
    score: number;
  }>;
  recommendations: string[];
};

export function canClearOwnedWorkbench(input: {
  prompt: string;
  assistantResponse: string;
  suggestion: string | null;
  undoDepth: number;
}): boolean {
  return Boolean(
    input.prompt
    || input.assistantResponse
    || input.suggestion
    || input.undoDepth > 0
  );
}

/**
 * Score only text the user placed in Measurably's owned editor. The result is
 * derived in-process and contains no prompt content, fingerprint, or stable ID.
 */
export function assessOwnedPrompt(prompt: string): OwnedPromptAssessment | null {
  const normalized = prompt.replace(/\r\n/gu, "\n").trim();
  if (!normalized || new TextEncoder().encode(normalized).byteLength > promptByteLimit) {
    return null;
  }

  const score = scorePrompt(normalized);
  const dimensions = (Object.keys(score.dimensions) as DimensionKey[])
    .map((id) => ({
      id,
      name: score.dimensions[id].name,
      score: score.dimensions[id].score,
    }))
    .sort((left, right) => left.score - right.score);
  const recommendations = dimensions
    .map(({ id }) => score.dimensions[id].tips[0])
    .filter((tip): tip is string => Boolean(tip))
    .slice(0, 2);

  return {
    overall: score.overall,
    estimatedTokens: score.estimatedTokens,
    dimensions,
    recommendations: recommendations.length > 0
      ? recommendations
      : ["This prompt is balanced across all six readiness dimensions."],
  };
}

export function rewriteOwnedPrompt(prompt: string, action: PromptAction) {
  return transformPromptLocally(prompt, action);
}

export function suggestFromOwnedContext(prompt: string, assistantResponse: string) {
  const context = parseNextPromptContext({
    schema_version: "next-context.1",
    turns: [
      { role: "user", content: prompt },
      { role: "assistant", content: assistantResponse },
    ],
  });
  return suggestNextPrompt(context);
}

export function contentFreeCoachError(error: unknown): string {
  const code = error instanceof Error ? error.message : "invalid_input";
  if (code === "prompt_empty") return "Enter a prompt first.";
  if (code === "prompt_too_long" || code === "payload_too_large") {
    return "The local input limit was exceeded.";
  }
  if (code === "unsafe_control_character") return "The editor contains unsupported control characters.";
  return "The local Rules engine could not process this input.";
}
