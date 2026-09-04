import { NEXT_PROMPT_REASON_IDS as RUNTIME_NEXT_PROMPT_REASON_IDS } from "./next-runtime";
import {
  MAX_PROMPT_CHARACTERS as RUNTIME_MAX_PROMPT_CHARACTERS,
  PROMPT_ACTIONS as RUNTIME_PROMPT_ACTIONS,
  PROMPT_ACTION_DEFINITIONS as RUNTIME_PROMPT_ACTION_DEFINITIONS,
} from "./rules-runtime";

export const PROMPT_ACTIONS = RUNTIME_PROMPT_ACTIONS;

export type PromptAction = (typeof PROMPT_ACTIONS)[number];

export interface PromptActionDefinition {
  id: PromptAction;
  label: string;
  description: string;
}

export const PROMPT_ACTION_DEFINITIONS =
  RUNTIME_PROMPT_ACTION_DEFINITIONS as readonly PromptActionDefinition[];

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

export const MAX_PROMPT_CHARACTERS = RUNTIME_MAX_PROMPT_CHARACTERS;
