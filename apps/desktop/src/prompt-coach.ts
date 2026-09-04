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

export type PromptAction = "enhance" | "polish" | "formalize" | "shorten" | "structure";

export const promptActions = PROMPT_ACTION_DEFINITIONS as ReadonlyArray<{
  id: PromptAction;
  label: string;
  description: string;
}>;

export const promptByteLimit = MAX_PROMPT_BYTES;
export const assistantResponseByteLimit = MAX_NEXT_ASSISTANT_TURN_BYTES;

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
