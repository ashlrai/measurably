import { NEXT_PROMPT_REASON_IDS as RUNTIME_NEXT_PROMPT_REASON_IDS } from "./next-runtime";

export const PROMPT_ACTIONS = [
  "enhance",
  "polish",
  "formalize",
  "shorten",
  "structure",
] as const;

export type PromptAction = (typeof PROMPT_ACTIONS)[number];

export interface PromptActionDefinition {
  id: PromptAction;
  label: string;
  description: string;
}

export const PROMPT_ACTION_DEFINITIONS: readonly PromptActionDefinition[] = [
  {
    id: "enhance",
    label: "Enhance",
    description: "Add useful context, constraints, and output placeholders.",
  },
  {
    id: "polish",
    label: "Polish",
    description: "Clean up phrasing and flow without changing the request.",
  },
  {
    id: "formalize",
    label: "Formalize",
    description: "Use a more direct, professional tone.",
  },
  {
    id: "shorten",
    label: "Shorten",
    description: "Remove filler while retaining requirements.",
  },
  {
    id: "structure",
    label: "Structure",
    description: "Organize the request into task, context, constraints, and output.",
  },
] as const;

export interface PromptTransformation {
  action: PromptAction;
  prompt: string;
  scoreBefore: number;
  scoreAfter: number;
  changed: boolean;
  notices: string[];
}

export interface PromptRecommendation {
  dimension: string;
  message: string;
}

export const NEXT_PROMPT_REASON_IDS = RUNTIME_NEXT_PROMPT_REASON_IDS;

export type NextPromptReasonId = (typeof NEXT_PROMPT_REASON_IDS)[number];

export interface NextPromptTurn {
  role: "user" | "assistant";
  content: string;
}

export interface NextPromptContext {
  schema_version: "next-context.1";
  turns: NextPromptTurn[];
}

export interface NextPromptSuggestion {
  schema_version: "next-suggestion.1";
  prompt: string;
  reason_id: NextPromptReasonId;
}

export const MAX_PROMPT_CHARACTERS = 10_000;
