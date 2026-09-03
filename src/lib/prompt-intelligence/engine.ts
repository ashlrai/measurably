import { scorePrompt } from "@/lib/scoring/engine";
import type { DimensionKey, PromptScore } from "@/lib/scoring/types";
import {
  MAX_PROMPT_CHARACTERS,
  type PromptAction,
  type PromptRecommendation,
  type PromptTransformation,
  type NextPromptContext,
  type NextPromptSuggestion,
} from "./contracts";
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

const CONTRACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bcan't\b/gi, "cannot"],
  [/\bwon't\b/gi, "will not"],
  [/\bdon't\b/gi, "do not"],
  [/\bdoesn't\b/gi, "does not"],
  [/\bisn't\b/gi, "is not"],
  [/\baren't\b/gi, "are not"],
  [/\bshouldn't\b/gi, "should not"],
  [/\bcouldn't\b/gi, "could not"],
  [/\bwouldn't\b/gi, "would not"],
  [/\bi'm\b/gi, "I am"],
  [/\bi've\b/gi, "I have"],
];

function looksLikeCodeLine(line: string): boolean {
  return (
    /^(?: {4}|\t)/.test(line) ||
    /^\s*(?:const|let|var|function|class|interface|type|enum|import|export|async|await|return|throw|try|catch|if\s*\(|for\s*\(|while\s*\(|def|from|SELECT\b|INSERT\b|UPDATE\b|DELETE\b|CREATE\b)/i.test(line) ||
    /^\s*[A-Za-z_$][\w$.-]*\s*(?::|=>|=)\s*\S+/.test(line) ||
    /^\s*[A-Za-z_$][\w$.-]*\s*\(/.test(line) ||
    /^\s*["'][^"']+["']\s*:/.test(line) ||
    /^\s*["'`].*["'`]\s*,?\s*$/.test(line) ||
    /^\s*<\/?[A-Za-z][^>]*>/.test(line) ||
    /[{};]\s*$/.test(line)
  );
}

function transformProseLines(segment: string, transform: (segment: string) => string): string {
  return segment
    .split("\n")
    .map((line) => (looksLikeCodeLine(line) ? line : transform(line)))
    .join("\n");
}

function mapOutsideCode(text: string, transform: (segment: string) => string): string {
  let result = "";
  let cursor = 0;

  while (cursor < text.length) {
    const fenceStart = text.indexOf("```", cursor);
    const tildeFenceStart = text.indexOf("~~~", cursor);
    const inlineStart = text.indexOf("`", cursor);
    const candidates = [fenceStart, tildeFenceStart, inlineStart].filter((index) => index >= 0);
    const nextStart = candidates.length > 0 ? Math.min(...candidates) : -1;

    if (nextStart < 0) {
      result += transformProseLines(text.slice(cursor), transform);
      break;
    }

    result += transformProseLines(text.slice(cursor, nextStart), transform);
    const marker = text.startsWith("```", nextStart)
      ? "```"
      : text.startsWith("~~~", nextStart)
        ? "~~~"
        : "`";
    const contentStart = nextStart + marker.length;
    const closing = text.indexOf(marker, contentStart);
    if (closing < 0) {
      result += text.slice(nextStart);
      break;
    }

    result += text.slice(nextStart, closing + marker.length);
    cursor = closing + marker.length;
  }

  return result;
}

function normalize(text: string): string {
  return mapOutsideCode(text, (segment) =>
    segment
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
  ).trim();
}

function capitalizeOpening(text: string): string {
  return text.replace(/^([\s>*#-]*)([a-z])/, (_match, prefix: string, letter: string) =>
    `${prefix}${letter.toUpperCase()}`
  );
}

function polish(text: string): string {
  return capitalizeOpening(
    normalize(
      mapOutsideCode(text, (segment) =>
        segment
          .replace(/^\s*(?:hey|hi)[,!]?\s+/i, "")
          .replace(/^\s*(?:could|would) you please\s+/i, "Please ")
          .replace(/^\s*can you please\s+/i, "Please ")
          .replace(/\s+([,.;:!?])/g, "$1")
      )
    )
  );
}

function formalize(text: string): string {
  let result = polish(text);
  result = mapOutsideCode(result, (segment) => {
    let formal = segment
      .replace(/\b(?:kind of|sort of)\b/gi, "somewhat")
      .replace(/\ba lot of\b/gi, "many")
      .replace(/\bASAP\b/g, "as soon as practical");

    for (const [pattern, replacement] of CONTRACTIONS) {
      formal = formal.replace(pattern, replacement);
    }

    return formal;
  });

  return normalize(result);
}

function shorten(text: string): string {
  return capitalizeOpening(
    normalize(
      mapOutsideCode(text, (segment) =>
        segment
          .replace(
            /^\s*(?:i (?:was wondering|would like to know) if|would it be possible (?:for you )?to|could you please|can you please)\s+/i,
            ""
          )
          .replace(/\b(?:basically|actually|really|very|simply|honestly|obviously|clearly)\b[ ,]*/gi, "")
          .replace(/\b(?:in order to)\b/gi, "to")
          .replace(/\b(?:at this point in time)\b/gi, "now")
          .replace(/\b(?:due to the fact that)\b/gi, "because")
          .replace(/\s+([,.;:!?])/g, "$1")
      )
    )
  );
}

function structure(text: string): string {
  const base = polish(text);

  if (/^#{1,3}\s+(?:task|goal|context|constraints?|output)/im.test(base)) {
    return base;
  }

  return [
    "## Task",
    base,
    "",
    "## Context",
    "- [Relevant background, current state, and target audience]",
    "",
    "## Constraints",
    "- [Requirements, exclusions, tools, limits, and details that must be preserved]",
    "",
    "## Output",
    "- [Required format, length, tone, and acceptance criteria]",
  ].join("\n");
}

function enhance(text: string, score: PromptScore): string {
  const base = polish(text);
  const sections = ["## Task", base];

  if (score.dimensions.contextEngineering.score < 70) {
    sections.push("", "## Context", "- [Add only the background, audience, and current state needed to answer well]");
  }

  if (score.dimensions.specificity.score < 70) {
    sections.push("", "## Success criteria", "- [Define the exact outcome and evidence that will count as complete]");
  }

  if (score.dimensions.taskDecomposition.score < 65 && base.split(/\s+/).length > 25) {
    sections.push("", "## Approach", "1. [First deliverable]", "2. [Second deliverable]", "3. Verify the result against the success criteria.");
  }

  if (score.dimensions.outputSpecification.score < 75) {
    sections.push("", "## Output", "- [Specify format, length, tone, and required sections]");
  }

  if (score.dimensions.iterationQuality.score < 55) {
    sections.push("", "## Revision boundary", "- Preserve the stated intent and flag missing information instead of inventing it.");
  }

  return sections.join("\n");
}

export function transformPromptLocally(prompt: string, action: PromptAction): PromptTransformation {
  const original = prompt.trim();

  if (!original) {
    throw new Error("prompt_empty");
  }
  if (original.length > MAX_PROMPT_CHARACTERS) {
    throw new Error("prompt_too_long");
  }

  const before = scorePrompt(original);
  let transformed: string;

  switch (action) {
    case "enhance":
      transformed = enhance(original, before);
      break;
    case "polish":
      transformed = polish(original);
      break;
    case "formalize":
      transformed = formalize(original);
      break;
    case "shorten":
      transformed = shorten(original);
      break;
    case "structure":
      transformed = structure(original);
      break;
  }

  const exceededLimit = transformed.length > MAX_PROMPT_CHARACTERS;
  const bounded = exceededLimit ? original : transformed.trim();
  const after = scorePrompt(bounded);
  const notices = [
    "Processed locally with deterministic rules.",
    "Review bracketed placeholders before sending.",
  ];

  if (exceededLimit) {
    notices.push("No changes were applied because the enhanced prompt would exceed 10,000 characters.");
  }

  return {
    action,
    prompt: bounded,
    scoreBefore: before.overall,
    scoreAfter: after.overall,
    changed: !exceededLimit && bounded !== original,
    notices,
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
