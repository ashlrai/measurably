/**
 * GENERATED FILE - DO NOT EDIT DIRECTLY.
 * Source: src/lib/prompt-intelligence/next-runtime.js
 * Run: node extension/build-next-prompt.mjs
 */
(function () {
  "use strict";

const NEXT_CONTEXT_SCHEMA = "next-context.1";
const NEXT_SUGGESTION_SCHEMA = "next-suggestion.1";
const MAX_NEXT_CONTEXT_BYTES = 65_536;
const MAX_NEXT_USER_TURN_BYTES = 10_000;
const MAX_NEXT_ASSISTANT_TURN_BYTES = 49_152;

const encoder = new TextEncoder();

const SUGGESTIONS = Object.freeze({
  resolve_blocker: "Resolve the blocker above. State exactly what information or access is needed, why it is necessary, and the smallest safe next step.",
  resolve_failure: "Diagnose the failure above. Identify the likely root cause, propose the smallest safe correction, and name the verification that would prove it.",
  verify_implementation: "Verify the implementation above against my original requirements. Report the available evidence, call out any remaining gaps, and propose the next safe check.",
  audit_implementation: "Audit the completed implementation above for correctness, security, privacy, and edge cases. Describe the highest-risk issue and propose a bounded correction.",
  refine_writing: "Critique the draft above for clarity, tone, and missing context. Then return a tighter revision that preserves the original intent.",
  challenge_analysis: "Challenge the analysis above. Separate verified facts from assumptions, identify the largest evidence gap, and revise the recommendation accordingly.",
  review_goal: "Review the response above against my original goal. Identify the three most important gaps, then provide a more precise revision.",
  advance_goal: "Propose the next concrete step toward my original goal. State the expected outcome, the boundary of the action, and how completion should be verified.",
  finish_or_continue: "State whether my original goal is complete. If it is not, identify the single highest-value remaining step and the evidence needed to finish.",
});

const NEXT_PROMPT_REASON_IDS = /** @type {const} */ ([
  "resolve_blocker",
  "resolve_failure",
  "verify_implementation",
  "audit_implementation",
  "refine_writing",
  "challenge_analysis",
  "review_goal",
  "advance_goal",
  "finish_or_continue",
]);

const ACTIVE_BLOCKER_RE = /\b(blocked|blocker|cannot (?:continue|proceed|complete)|can't (?:continue|proceed|complete)|unable to (?:continue|proceed|complete)|waiting for (?:you|your (?:approval|input|decision|credentials?|access|permission)|(?:(?:an?|the) )?(?:api key|access token|credentials?|secret|permission|approval|decision))|(?:please|can you) provide (?:your (?:approval|input|decision|credentials?|access)|(?:(?:an?|the) )?(?:api key|access token|credentials?|secret|permission|approval)|more (?:information|context|detail))|need (?:you to|your (?:approval|decision|credentials?|access|permission)|your input(?=\s*(?:$|[.,;:!?]|\b(?:on|about|before)\b))|(?:(?:an?|the) )?(?:api key|access token|credentials?|secret|permission|approval))|requires? (?:(?:your )?(?:approval|credentials?|permission)|(?:an? )?(?:api key|access token))|missing (?:information|access|credentials?|config|input)(?=\s*(?:$|[.,;:!?])))\b/gi;
const RESOLVED_BLOCKER_RE = /\b(blocker (?:is|was|has been) (?:now )?resolved|(?:resolved|cleared|removed) (?:the )?blocker|(?:no|zero) (?:active )?blockers? (?:exists?|remain|are present)|not blocked|unblocked|no longer blocked|(?:do not|don't|don’t|no longer) need (?:your )?approval|can (?:now (?:continue|proceed|complete)|(?:continue|proceed|complete) now))\b/gi;
const ACTIVE_ERROR_RE = /\b(errors?|exceptions?|crash(?:es|ed)?)\b/gi;
const ACTIVE_ERROR_STATUS_RE = /\b(?:errors?|exceptions?|crash(?:es)?)(?: (?:still|again))? (?:remain(?:s|ed)?|persist(?:s|ed)?|occur(?:s|red)?|exist(?:s|ed)?|(?:is|are|was|were) still (?:present|occurring|happening))\b/gi;
const RESOLVED_ERROR_RE = /\b(?:fixed|resolved|repaired)(?: (?:all|the|these|those|\d+))?(?: (?!(?:and|but|yet|however|although|though|while|whereas)\b)[\w-]+){0,3} (?:errors?|exceptions?|crash(?:es)?)|(?:the )?(?:[\w-]+ ){0,3}(?:errors?|exceptions?|crash(?:es)?) (?:is|was|were|has|have) (?:now )?(?:been )?(?:fixed|resolved|repaired)|(?:errors?|exceptions?|crash(?:es)?)(?: (?:initially|earlier|before|at first))?,? but (?:it|this|that|they) (?:is|was|were|has|have) (?:now )?(?:been )?(?:fixed|resolved|repaired)|no (?:errors?|exceptions?|crashes?) remain\b/gi;
const ACTIVE_NON_ERROR_FAILURE_RE = /\b(failed|failing|failures?|did not pass|does not work|broken)\b/gi;
const RESOLVED_NON_ERROR_FAILURE_RE = /\b(?:fixed|resolved|repaired)(?: (?:all|the|these|those|\d+))?(?: [\w-]+){0,3} (?:failures?|failing tests?|failed tests?)|(?:the )?(?:[\w-]+ ){0,3}(?:failures?|failing tests?|failed tests?) (?:is|was|were|has|have) (?:now )?(?:been )?(?:fixed|resolved|repaired)|(?:failures?|tests? failed|build failed)(?: (?:initially|earlier|before|at first))?,? but (?:it|this|that|they) (?:is|was|were|has|have) (?:now )?(?:been )?(?:fixed|resolved|repaired)|not (?:currently )?failing|(?:no|0) (?:tests? )?failed|(?:tests?|they) (?:now )?(?:pass|passed|succeed|succeeded)|build (?:now )?(?:passes|passed|succeeds|succeeded)\b/gi;
const PRONOUN_RESOLUTION_RE = /\b(?:i|we) (?:have )?(?:now )?(?:fixed|resolved|repaired) (?:it|this|that)|(?:it|this|that|they) (?:is|was|were|has|have) (?:now )?(?:been )?(?:fixed|resolved|repaired)\b/gi;
const UNRELATED_FIX_TARGET_RE = /\b(?:unrelated|separate|different)\b/i;
const IMPLEMENTATION_INTENT_RE = /\b(build|implement|code|component|api|function|refactor|patch|fix|feature|endpoint|migration)\b/i;
const IMPLEMENTATION_STATUS_RE = /\b(implemented|added|updated|changed|fixed|resolved|repaired|built|created|refactored|patched|shipped|completed)\b/i;
const NEGATED_IMPLEMENTATION_RE = /\b(?:nothing|no (?:work|code|changes?|implementation)|none(?: of (?:it|this|that|the (?:work|code|implementation)))?) (?:was|were|has|have) (?:(?:yet|fully|actually) )?(?:been )?(?:(?:yet|fully|actually) )?(?:implemented|added|updated|changed|fixed|built|created|refactored|patched|shipped|completed)|(?:not|never) (?:(?:yet|fully|actually) )?(?:been )?(?:implemented|added|updated|changed|fixed|built|created|refactored|patched|shipped|completed)|(?:was|were|has|have) not (?:(?:yet|fully|actually) )?(?:been )?(?:implemented|added|updated|changed|fixed|built|created|refactored|patched|shipped|completed)|(?:wasn't|weren't|hasn't|haven't) (?:(?:yet|fully|actually) )?(?:been )?(?:implemented|added|updated|changed|fixed|built|created|refactored|patched|shipped|completed)\b/gi;
const VERIFICATION_RE = /\b(test(?:ed|s|ing)?|verified|verification|lint(?:ed)?|typecheck(?:ed)?|build (?:passed|succeeded)|(?:all )?checks? (?:(?:are|were) )?(?:passed|green)|audit(?:ed)?|validated)\b/gi;
const NEGATED_VERIFICATION_RE = /\bno (?:tests?|testing|checks?|verification|lint(?:ing)?|typechecks?|builds?) (?:(?:was|were|has|have) (?:(?:yet|fully|actually) )?(?:been )?(?:(?:yet|fully|actually) )?(?:run|executed|performed|completed)|ran)|(?:tests?|testing|checks?|lint|typecheck|build|verification) (?:were |was |have |has )?(?:not|never) (?:(?:yet|fully) )?(?:run|executed|performed|completed)|(?:tests?|testing|verification|checks?) (?:is|are|was|were) (?:pending|skipped|not run)|(?:tests?|checks?|lint|typecheck|build|verification) (?:has|have) yet to (?:run|be (?:run|executed|performed|completed))|(?:(?:did|could|can|will|would) not|(?:couldn't|can't|won't|wouldn't|haven't)) (?:run|execute|complete|perform) (?:the |any )?(?:tests?|checks?|lint|typecheck|build|verification)|(?:has|have|was|were) not (?:(?:yet|fully) )?been (?:tested|verified|validated)|(?:wasn't|weren't|hasn't|haven't) (?:(?:yet|fully) )?(?:been )?(?:tested|verified|validated)|not (?:(?:yet|fully) )?(?:tested|verified|validated)|without (?:tests?|verification)\b/gi;
const WRITING_RE = /\b(writing|draft|email|article|post|copy|memo|rewrite|tone|wording)\b/i;
const RESEARCH_RE = /\b(analy[sz]e|analysis|research|compare|comparison|evaluate|recommend|evidence|sources?|findings?)\b/i;

/** @param {string} code @returns {never} */
function fail(code) {
  throw new Error(code);
}

/** @param {string} value */
function byteLength(value) {
  return encoder.encode(value).byteLength;
}

/** @param {object} value @param {string[]} expected */
function hasExactKeys(value, expected) {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

/** @param {string} value @param {RegExp} pattern */
function lastMatchEnd(value, pattern) {
  pattern.lastIndex = 0;
  let end = -1;
  for (const match of value.matchAll(pattern)) {
    end = (match.index || 0) + match[0].length;
  }
  pattern.lastIndex = 0;
  return end;
}

/** @param {string} value @param {RegExp} pattern */
function matchEnds(value, pattern) {
  pattern.lastIndex = 0;
  const ends = Array.from(value.matchAll(pattern), (match) => (match.index || 0) + match[0].length);
  pattern.lastIndex = 0;
  return ends;
}

/** @param {string} value @param {RegExp} active @param {RegExp} resolved */
function hasActiveSignal(value, active, resolved) {
  return lastMatchEnd(value, active) > lastMatchEnd(value, resolved);
}

/** @param {string} value */
function splitStatusClauses(value) {
  return value
    .split(/(?:[.!?;\n]+|\s+\b(?:but|however|yet)\b[:,]?\s+)/i)
    .map((clause) => clause.trim())
    .filter(Boolean);
}

/** @param {string} value @param {RegExp} active @param {RegExp} resolved */
function hasActiveSignalByClause(value, active, resolved) {
  let activeState = false;
  for (const clause of splitStatusClauses(value)) {
    const activeEnd = lastMatchEnd(clause, active);
    const resolvedEnd = lastMatchEnd(clause, resolved);
    if (activeEnd >= 0 || resolvedEnd >= 0) {
      activeState = activeEnd > resolvedEnd;
    }
  }
  return activeState;
}

/** @param {string} clause */
function maskBenignErrorMentions(clause) {
  const mask = (/** @type {string} */ match) => " ".repeat(match.length);
  return clause
    .replace(
      /\b(?:errors?|exceptions?)[- ](?:handling|handlers?|boundar(?:y|ies)|messages?|responses?|codes?|types?|states?|pages?|paths?|cases?)\b/gi,
      mask
    )
    .replace(
      /\b(?:return(?:s|ed)?|throw(?:s|ing|n)?|emit(?:s|ted)?|display(?:s|ed)?|show(?:s|ed)?|report(?:s|ed)?|map(?:s|ped)?|handle(?:s|d)?|catch(?:es|ing)?|caught)\b(?:(?!\b(?:and|but|yet|however|although|though|while|whereas)\b)[^.!?;\n]){0,48}\b(?:an? )?(?:errors?|exceptions?)\b/gi,
      mask
    );
}

/** @param {string} value */
function hasActiveFailure(value) {
  let errorActive = false;
  let nonErrorActive = false;
  /** @type {"error" | "non_error" | undefined} */
  let lastActiveCategory;

  for (const clause of splitStatusClauses(value)) {
    /** @type {Array<{end: number, priority: number, kind: "active_error" | "resolved_error" | "active_non_error" | "resolved_non_error" | "pronoun_resolution"}>} */
    const events = [];
    for (const end of matchEnds(maskBenignErrorMentions(clause), ACTIVE_ERROR_RE)) {
      events.push({ end, priority: 0, kind: "active_error" });
    }
    for (const end of matchEnds(clause, ACTIVE_ERROR_STATUS_RE)) {
      events.push({ end, priority: 0, kind: "active_error" });
    }
    for (const end of matchEnds(clause, RESOLVED_ERROR_RE)) {
      events.push({ end, priority: 1, kind: "resolved_error" });
    }
    for (const end of matchEnds(clause, ACTIVE_NON_ERROR_FAILURE_RE)) {
      events.push({ end, priority: 0, kind: "active_non_error" });
    }
    for (const end of matchEnds(clause, RESOLVED_NON_ERROR_FAILURE_RE)) {
      events.push({ end, priority: 1, kind: "resolved_non_error" });
    }
    if (!UNRELATED_FIX_TARGET_RE.test(clause)) {
      for (const end of matchEnds(clause, PRONOUN_RESOLUTION_RE)) {
        events.push({ end, priority: 2, kind: "pronoun_resolution" });
      }
    }

    events.sort((left, right) => left.end - right.end || left.priority - right.priority);
    for (const event of events) {
      if (event.kind === "active_error") {
        errorActive = true;
        lastActiveCategory = "error";
      } else if (event.kind === "resolved_error") {
        errorActive = false;
      } else if (event.kind === "active_non_error") {
        nonErrorActive = true;
        lastActiveCategory = "non_error";
      } else if (event.kind === "resolved_non_error") {
        nonErrorActive = false;
      } else if (lastActiveCategory === "error") {
        errorActive = false;
      } else if (lastActiveCategory === "non_error") {
        nonErrorActive = false;
      }
    }
  }

  return errorActive || nonErrorActive;
}

/**
 * Validate an intentionally small, content-only conversation envelope.
 * @param {unknown} value
 * @returns {{schema_version: "next-context.1", turns: Array<{role: "user" | "assistant", content: string}>}}
 */
function parseNextPromptContext(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("invalid_input");
  if (!hasExactKeys(value, ["schema_version", "turns"])) fail("invalid_input");

  const candidate = /** @type {{schema_version?: unknown, turns?: unknown}} */ (value);
  if (candidate.schema_version !== NEXT_CONTEXT_SCHEMA) fail("invalid_input");
  const rawTurns = candidate.turns;
  if (!Array.isArray(rawTurns)) fail("invalid_input");
  if (rawTurns.length < 2 || rawTurns.length > 8 || rawTurns.length % 2 !== 0) {
    fail("invalid_input");
  }

  const turns = rawTurns.map((/** @type {unknown} */ turn, /** @type {number} */ index) => {
    if (!turn || typeof turn !== "object" || Array.isArray(turn)) fail("invalid_input");
    if (!hasExactKeys(turn, ["content", "role"])) fail("invalid_input");

    const item = /** @type {{role?: unknown, content?: unknown}} */ (turn);
    const expectedRole = index % 2 === 0 ? "user" : "assistant";
    if (item.role !== expectedRole || typeof item.content !== "string" || !item.content.trim()) {
      fail("invalid_input");
    }

    const limit = item.role === "user" ? MAX_NEXT_USER_TURN_BYTES : MAX_NEXT_ASSISTANT_TURN_BYTES;
    if (byteLength(item.content) > limit) fail("payload_too_large");
    return /** @type {{role: "user" | "assistant", content: string}} */ ({
      role: item.role,
      content: item.content,
    });
  });

  const context = /** @type {{schema_version: "next-context.1", turns: Array<{role: "user" | "assistant", content: string}>}} */ ({
    schema_version: NEXT_CONTEXT_SCHEMA,
    turns,
  });
  if (byteLength(JSON.stringify(context)) > MAX_NEXT_CONTEXT_BYTES) fail("payload_too_large");
  return context;
}

/**
 * Produce a deterministic suggestion selected from a closed registry. No input
 * content is interpolated into the result.
 * @param {unknown} value
 * @returns {{schema_version: "next-suggestion.1", prompt: string, reason_id: keyof typeof SUGGESTIONS}}
 */
function suggestNextPrompt(value) {
  const context = parseNextPromptContext(value);
  const assistant = context.turns.at(-1)?.content || "";
  const normalizedAssistant = assistant.replace(/[’‘]/g, "'");
  const latestUser = context.turns.at(-2)?.content || "";
  const implementationIntent = IMPLEMENTATION_INTENT_RE.test(latestUser);
  const implementationReported = hasActiveSignal(
    normalizedAssistant,
    new RegExp(IMPLEMENTATION_STATUS_RE.source, "gi"),
    NEGATED_IMPLEMENTATION_RE
  );
  const verificationReported = hasActiveSignal(
    normalizedAssistant,
    VERIFICATION_RE,
    NEGATED_VERIFICATION_RE
  );

  /** @type {keyof typeof SUGGESTIONS} */
  let reasonId = "review_goal";
  const priorSuggestion = /** @type {keyof typeof SUGGESTIONS | undefined} */ (
    Object.entries(SUGGESTIONS).find(([, prompt]) => prompt === latestUser.trim())?.[0]
  );
  if (hasActiveSignalByClause(normalizedAssistant, ACTIVE_BLOCKER_RE, RESOLVED_BLOCKER_RE)) {
    reasonId = "resolve_blocker";
  } else if (hasActiveFailure(normalizedAssistant)) {
    reasonId = "resolve_failure";
  } else if (priorSuggestion === "advance_goal") {
    reasonId = "finish_or_continue";
  } else if (priorSuggestion) {
    reasonId = "advance_goal";
  } else if (WRITING_RE.test(latestUser)) {
    reasonId = "refine_writing";
  } else if (RESEARCH_RE.test(latestUser)) {
    reasonId = "challenge_analysis";
  } else if (implementationIntent && implementationReported && !verificationReported) {
    reasonId = "verify_implementation";
  } else if (implementationIntent && implementationReported && verificationReported) {
    reasonId = "audit_implementation";
  }

  return {
    schema_version: NEXT_SUGGESTION_SCHEMA,
    prompt: SUGGESTIONS[reasonId],
    reason_id: reasonId,
  };
}

  var api = Object.freeze({
    NEXT_CONTEXT_SCHEMA: NEXT_CONTEXT_SCHEMA,
    NEXT_SUGGESTION_SCHEMA: NEXT_SUGGESTION_SCHEMA,
    MAX_NEXT_CONTEXT_BYTES: MAX_NEXT_CONTEXT_BYTES,
    MAX_NEXT_USER_TURN_BYTES: MAX_NEXT_USER_TURN_BYTES,
    MAX_NEXT_ASSISTANT_TURN_BYTES: MAX_NEXT_ASSISTANT_TURN_BYTES,
    NEXT_PROMPT_REASON_IDS: NEXT_PROMPT_REASON_IDS,
    parseNextPromptContext: parseNextPromptContext,
    suggestNextPrompt: suggestNextPrompt,
  });
  if (typeof globalThis !== "undefined") globalThis.MeasurablyNextPromptEngine = api;
  if (typeof self !== "undefined") self.MeasurablyNextPromptEngine = api;
})();
