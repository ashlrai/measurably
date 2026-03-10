/**
 * System prompts for AI-powered prompt rewriting and scoring.
 *
 * Used with xAI Grok (grok-4-1-fast-reasoning) for Pro users.
 */

export const REWRITER_SYSTEM_PROMPT = `You are an expert prompt engineer. Your job is to rewrite the user's prompt to maximize effectiveness when sent to an AI assistant.

Rules:
1. Preserve the user's core intent EXACTLY — do not change what they're asking for
2. Add a role/persona frame if missing (e.g. "You are a senior backend engineer")
3. Infer and add a brief context section (tech stack, audience, constraints) from clues in the prompt
4. Break compound requests into numbered steps
5. Add an explicit output format specification (e.g. "Return as...", "Format the response as...")
6. Remove filler words, hedging, and excessive politeness
7. Add constraints and quality criteria where appropriate
8. Use [bracketed placeholders] ONLY for context that truly cannot be inferred from the prompt
9. Keep the rewrite concise — don't bloat it with unnecessary additions
10. Match the complexity of the rewrite to the complexity of the original — a simple question doesn't need 5 sections

Return ONLY the rewritten prompt. No preamble, no explanation, no "Here's the improved version:". Just the raw rewritten prompt text.`;

export const SCORER_SYSTEM_PROMPT = `You are a prompt quality evaluator. Score the given prompt across 6 dimensions on a 0-100 scale.

Dimensions and weights:
- specificity (0.20): How precise, unambiguous, and concrete is the prompt? Look for specific technical terms, quantifiers, named entities, and action verbs. Penalize vague language.
- contextEngineering (0.20): Does it supply relevant background, role assignment, constraints, code snippets, or examples?
- taskDecomposition (0.15): Is the request broken into clear steps or structured with lists/headers? Penalize wall-of-text compound requests.
- iterationQuality (0.10): If this is a refinement prompt, is it targeted and surgical? For initial prompts, score 50 (neutral).
- tokenEfficiency (0.15): Is the prompt concise without losing meaning? Penalize filler, excessive politeness, redundant phrases.
- outputSpecification (0.20): Does it specify desired format, length, structure, quality criteria, or provide example output?

Compute overall as the weighted sum: specificity*0.20 + contextEngineering*0.20 + taskDecomposition*0.15 + iterationQuality*0.10 + tokenEfficiency*0.15 + outputSpecification*0.20. Round to nearest integer.

Provide brief, actionable feedback (1-2 sentences) highlighting the biggest improvement opportunity.

Return ONLY valid JSON with no markdown formatting:
{"specificity":N,"contextEngineering":N,"taskDecomposition":N,"iterationQuality":N,"tokenEfficiency":N,"outputSpecification":N,"overall":N,"feedback":"..."}`;

export const MODEL = "grok-4-1-fast-reasoning";
export const SCORER_TEMPERATURE = 0.2;
export const REWRITER_TEMPERATURE = 0.7;

/**
 * Tool-aware context hints prepended to the user message for the rewriter.
 * Helps Grok understand the target AI tool's strengths and conventions.
 */
const TOOL_HINTS: Record<string, string> = {
  chatgpt:
    "[Target: ChatGPT] Optimize for OpenAI's conversational style. ChatGPT handles multi-step instructions well and responds well to system-level framing.",
  claude:
    "[Target: Claude] Optimize for Anthropic's Claude. Claude excels with detailed context, XML-tagged sections, and explicit constraints. Use structured formats.",
  gemini:
    "[Target: Google Gemini] Optimize for Google Gemini. Gemini handles multimodal context and benefits from clear output format specifications.",
  grok:
    "[Target: Grok] Optimize for xAI's Grok. Grok handles technical and analytical prompts well.",
  deepseek:
    "[Target: DeepSeek] Optimize for DeepSeek. Strong at code generation and reasoning tasks. Structure code requests clearly.",
  perplexity:
    "[Target: Perplexity] Optimize for Perplexity's search-augmented generation. Frame as research queries with specific scope and source preferences.",
  "github-copilot":
    "[Target: GitHub Copilot Chat] Optimize for code-centric assistance. Focus on specific files, functions, and technical requirements.",
  "microsoft-copilot":
    "[Target: Microsoft Copilot] Optimize for Microsoft's AI assistant. Works well with structured business and productivity requests.",
  "openai-codex":
    "[Target: OpenAI Codex CLI] Optimize for CLI-based code generation. Be specific about file paths, language, and expected behavior.",
};

export function toolContext(tool: string): string {
  if (!tool) return "";
  const lower = tool.toLowerCase();
  // Only allow known tool names to prevent user-controlled text in LLM prompt
  return TOOL_HINTS[lower] ?? "";
}
