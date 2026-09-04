// Generated from src/lib/prompt-intelligence/rules-runtime.js.
// Run `node extension/build-prompt-actions.mjs` after changing the canonical runtime.
(function () {
  "use strict";

// Canonical deterministic Rules-tier prompt transformation runtime.
// Keep this module browser-safe: no network, persistence, environment, clock,
// randomness, logging, or platform APIs belong here.

const PROMPT_TRANSFORMATION_SCHEMA = "prompt-transformation.1";
const MAX_PROMPT_CHARACTERS = 10_000;
const MAX_PROMPT_BYTES = 10_000;
const PROMPT_ACTIONS = /** @type {const} */ ([
  "enhance",
  "polish",
  "formalize",
  "shorten",
  "structure",
]);

const PROMPT_ACTION_DEFINITIONS = Object.freeze([
  { id: "enhance", label: "Enhance", description: "Add useful context, constraints, and output placeholders." },
  { id: "polish", label: "Polish", description: "Clean up phrasing and flow without changing the request." },
  { id: "formalize", label: "Formalize", description: "Use a more direct, professional tone." },
  { id: "shorten", label: "Shorten", description: "Remove filler while retaining requirements." },
  { id: "structure", label: "Structure", description: "Organize the request into task, context, constraints, and output." },
]);

const encoder = new TextEncoder();
const UNSAFE_CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
/** @type {ReadonlyArray<readonly [RegExp, string]>} */
const CONTRACTIONS = [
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

/** @param {string} value */
function byteLength(value) {
  return encoder.encode(value).byteLength;
}

/** @param {string} line */
function looksLikeCodeLine(line) {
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

/** @param {string} segment @param {(segment: string) => string} transform */
function transformProseLines(segment, transform) {
  return segment
    .split("\n")
    .map((line) => (looksLikeCodeLine(line) ? line : transform(line)))
    .join("\n");
}

/** @param {string} text @param {(segment: string) => string} transform */
function mapOutsideCode(text, transform) {
  let result = "";
  let cursor = 0;

  while (cursor < text.length) {
    const candidates = [text.indexOf("```", cursor), text.indexOf("~~~", cursor), text.indexOf("`", cursor)]
      .filter((index) => index >= 0);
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

/** @param {string} text */
function normalize(text) {
  return mapOutsideCode(text, (segment) => segment.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n")).trim();
}

/** @param {string} text */
function capitalizeOpening(text) {
  return text.replace(/^([\s>*#-]*)([a-z])/, (_match, prefix, letter) => `${prefix}${letter.toUpperCase()}`);
}

/** @param {string} text */
function polish(text) {
  return capitalizeOpening(normalize(mapOutsideCode(text, (segment) => segment
    .replace(/^\s*(?:hey|hi)[,!]?\s+/i, "")
    .replace(/^\s*(?:could|would) you please\s+/i, "Please ")
    .replace(/^\s*can you please\s+/i, "Please ")
    .replace(/\s+([,.;:!?])/g, "$1"))));
}

/** @param {string} text */
function formalize(text) {
  let result = polish(text);
  result = mapOutsideCode(result, (segment) => {
    let formal = segment
      .replace(/\b(?:kind of|sort of)\b/gi, "somewhat")
      .replace(/\ba lot of\b/gi, "many")
      .replace(/\bASAP\b/g, "as soon as practical");
    for (const [pattern, replacement] of CONTRACTIONS) formal = formal.replace(pattern, replacement);
    return formal;
  });
  return normalize(result);
}

/** @param {string} text */
function shorten(text) {
  return capitalizeOpening(normalize(mapOutsideCode(text, (segment) => segment
    .replace(/^\s*(?:i (?:was wondering|would like to know) if(?: you could please)?|would it be possible (?:for you )?to|could you please|can you please)\s+/i, "")
    .replace(/\b(?:basically|actually|really|very|simply|honestly|obviously|clearly)\b[ ,]*/gi, "")
    .replace(/\b(?:in order to)\b/gi, "to")
    .replace(/\b(?:at this point in time)\b/gi, "now")
    .replace(/\b(?:due to the fact that)\b/gi, "because")
    .replace(/\s+([,.;:!?])/g, "$1"))));
}

/** @param {string} text */
function structure(text) {
  const base = polish(text);
  if (/^#{1,3}\s+(?:task|goal|context|constraints?|output)/im.test(base)) return base;
  return [
    "## Task", base, "", "## Context",
    "- [Relevant background, current state, and target audience]", "", "## Constraints",
    "- [Requirements, exclusions, tools, limits, and details that must be preserved]", "", "## Output",
    "- [Required format, length, tone, and acceptance criteria]",
  ].join("\n");
}

/** @param {string} text */
function enhance(text) {
  const base = polish(text);
  const sections = [
    "## Task", base, "", "## Context",
    "- [Add only the background, audience, and current state needed to answer well]", "", "## Success criteria",
    "- [Define the exact outcome and evidence that will count as complete]",
  ];
  if (base.split(/\s+/).length > 25) {
    sections.push("", "## Approach", "1. [First deliverable]", "2. [Second deliverable]", "3. Verify the result against the success criteria.");
  }
  sections.push("", "## Output", "- [Specify format, length, tone, and required sections]", "", "## Revision boundary", "- Preserve the stated intent and flag missing information instead of inventing it.");
  return sections.join("\n");
}

/**
 * @param {unknown} prompt
 * @param {unknown} action
 * @returns {{schema_version: "prompt-transformation.1", tier: "rules", action: "enhance" | "polish" | "formalize" | "shorten" | "structure", prompt: string, changed: boolean, notices: string[]}}
 */
function transformPromptLocally(prompt, action) {
  if (typeof prompt !== "string") throw new Error("invalid_input");
  if (!PROMPT_ACTIONS.includes(/** @type {any} */ (action))) throw new Error("invalid_action");
  if (prompt.length > MAX_PROMPT_CHARACTERS || byteLength(prompt) > MAX_PROMPT_BYTES) {
    throw new Error("prompt_too_long");
  }

  const original = prompt.replace(/\r\n/g, "\n").trim();
  if (!original) throw new Error("prompt_empty");
  if (UNSAFE_CONTROL_RE.test(original)) throw new Error("unsafe_control_character");

  let transformed;
  switch (action) {
    case "enhance": transformed = enhance(original); break;
    case "polish": transformed = polish(original); break;
    case "formalize": transformed = formalize(original); break;
    case "shorten": transformed = shorten(original); break;
    case "structure": transformed = structure(original); break;
    default: throw new Error("invalid_action");
  }

  const exceededLimit = transformed.length > MAX_PROMPT_CHARACTERS || byteLength(transformed) > MAX_PROMPT_BYTES;
  const bounded = exceededLimit ? original : transformed.trim();
  const notices = [
    "Processed locally with deterministic rules.",
    "Review bracketed placeholders before sending.",
  ];
  if (exceededLimit) notices.push("No changes were applied because the rewritten prompt would exceed 10,000 UTF-8 bytes.");

  return {
    schema_version: PROMPT_TRANSFORMATION_SCHEMA,
    tier: "rules",
    action,
    prompt: bounded,
    changed: !exceededLimit && bounded !== original,
    notices,
  };
}

  self.MeasurablyPromptActions = Object.freeze({
    PROMPT_TRANSFORMATION_SCHEMA,
    MAX_PROMPT_CHARACTERS,
    MAX_PROMPT_BYTES,
    PROMPT_ACTIONS,
    PROMPT_ACTION_DEFINITIONS,
    transformPromptLocally,
  });
})();
