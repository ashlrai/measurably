import { scorePrompt } from "@/lib/scoring/engine";
import type { DimensionKey, PromptScore } from "@/lib/scoring/types";
import {
  type PromptAction,
  type PromptRecommendation,
  type PromptTransformation,
  type NextPromptContext,
  type NextPromptSuggestion,
} from "./contracts";
import { transformPromptLocally as transformPromptWithRules } from "./rules-runtime";
import { suggestNextPrompt as suggestNextPromptRuntime } from "./next-runtime";

const DIMENSION_RECOMMENDATIONS: Record<DimensionKey, PromptRecommendation> = {
  specificity: {
    dimension: "Specificity",
    message: "Name the exact outcome, inputs, and acceptance criteria.",
  },
  contextEngineering: {
    dimension: "Context",
    message: "Add only the background the assistant needs to make the decision.",
  },
  taskDecomposition: {
    dimension: "Structure",
    message: "Break a compound request into ordered steps or deliverables.",
  },
  iterationQuality: {
    dimension: "Iteration",
    message: "Say what to preserve, what to change, and how to verify the revision.",
  },
  tokenEfficiency: {
    dimension: "Efficiency",
    message: "Remove hedging, repeated instructions, and background that does not affect the answer.",
  },
  outputSpecification: {
    dimension: "Output",
    message: "Specify the response format, length, tone, and required sections.",
  },
};

export function transformPromptLocally(prompt: string, action: PromptAction): PromptTransformation {
  // Validate the raw byte envelope before running the more expensive AES analyzers.
  const result = transformPromptWithRules(prompt, action);
  const before = scorePrompt(prompt.replace(/\r\n/g, "\n").trim());
  const after = scorePrompt(result.prompt);

  return {
    action,
    prompt: result.prompt,
    scoreBefore: before.overall,
    scoreAfter: after.overall,
    changed: result.changed,
    notices: result.notices,
  };
}

export function getPromptRecommendations(score: PromptScore, limit = 3): PromptRecommendation[] {
  return (Object.keys(score.dimensions) as DimensionKey[])
    .sort((a, b) => score.dimensions[a].score - score.dimensions[b].score)
    .slice(0, Math.max(0, limit))
    .map((key) => DIMENSION_RECOMMENDATIONS[key]);
}

/**
 * Produces a conservative follow-up from the current prompt only. Conversation
 * context requires a separately consented session and is intentionally absent.
 */
export function suggestFollowUp(prompt: string): string {
  const normalized = prompt.toLowerCase();

  if (/\b(debug|fix|bug|error|failing|crash)\b/.test(normalized)) {
    return "Review the proposed fix above. Identify the root cause, add the smallest relevant regression test, and call out any remaining edge cases.";
  }
  if (/\b(build|implement|code|component|api|function|refactor)\b/.test(normalized)) {
    return "Review the implementation above against my original requirements. Find the highest-risk gap, make the minimal correction, and include the relevant verification.";
  }
  if (/\b(write|draft|email|article|post|copy|memo)\b/.test(normalized)) {
    return "Critique the draft above for clarity, tone, and missing context. Then return a tighter revision that preserves the original intent.";
  }
  if (/\b(analy[sz]e|research|compare|evaluate|recommend)\b/.test(normalized)) {
    return "Challenge the analysis above. Separate verified facts from assumptions, identify the biggest evidence gap, and revise the recommendation accordingly.";
  }

  return "Review the response above against my original goal. Identify the three most important gaps, then provide a more precise revision.";
}

export function suggestNextPrompt(context: NextPromptContext): NextPromptSuggestion {
  return suggestNextPromptRuntime(context) as NextPromptSuggestion;
}

export function shouldAcceptFollowUpShortcut(input: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  hasSuggestion: boolean;
}): boolean {
  return (
    input.key === "Enter" &&
    (input.ctrlKey || input.metaKey) &&
    !input.altKey &&
    !input.isComposing &&
    input.hasSuggestion
  );
}
