/**
 * Measurably Scoring Engine (Vanilla JS)
 *
 * Runs entirely on-device inside the extension context.
 * Scores prompts across 6 dimensions and returns an AES (AI Effectiveness Score).
 *
 * Dimensions:
 *   1. Specificity          – How precise and unambiguous is the prompt?
 *   2. Context Engineering   – Does the prompt supply relevant background/constraints?
 *   3. Task Decomposition    – Does the prompt break work into clear sub-tasks?
 *   4. Iteration Quality     – Does the prompt reference/refine prior output?
 *   5. Token Efficiency      – Is the prompt concise without losing meaning?
 *   6. Output Specification  – Does the prompt describe the desired output format/shape?
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const WORD_RE = /\S+/g;

  function wordCount(text) {
    const m = text.match(WORD_RE);
    return m ? m.length : 0;
  }

  function sentenceCount(text) {
    const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
    return sentences.length;
  }

  function estimateTokens(text) {
    // Rough GPT-style estimate: ~0.75 words per token for English
    return Math.ceil(wordCount(text) / 0.75);
  }

  function containsAny(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some((kw) => lower.includes(kw.toLowerCase()));
  }

  function countMatches(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.reduce(
      (n, kw) => n + (lower.includes(kw.toLowerCase()) ? 1 : 0),
      0
    );
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // ---------------------------------------------------------------------------
  // Dimension Weights (must sum to 1)
  // ---------------------------------------------------------------------------

  const WEIGHTS = {
    specificity: 0.2,
    contextEngineering: 0.2,
    taskDecomposition: 0.15,
    iterationQuality: 0.1,
    tokenEfficiency: 0.15,
    outputSpecification: 0.2,
  };

  // ---------------------------------------------------------------------------
  // 1. Specificity Analyzer
  // ---------------------------------------------------------------------------

  function analyzeSpecificity(text) {
    const words = wordCount(text);
    let score = 30; // baseline
    const tips = [];

    // Length contribution (very short prompts are vague)
    if (words >= 10) score += 5;
    if (words >= 20) score += 5;
    if (words >= 40) score += 5;

    // Quantitative details (numbers, percentages, dates)
    const numberMatches = text.match(/\b\d+(\.\d+)?(%|px|em|rem|ms|s|mb|gb|kb)?\b/gi);
    if (numberMatches && numberMatches.length > 0) {
      score += Math.min(numberMatches.length * 4, 15);
    } else {
      tips.push("Add specific numbers, quantities, or measurements where relevant.");
    }

    // Named entities / proper nouns (capitalized words not at sentence start)
    const properNouns = text.match(/(?<=[.!?\s])\s*[A-Z][a-z]{2,}/g);
    if (properNouns && properNouns.length >= 2) {
      score += 5;
    }

    // Technical / domain keywords
    const techKeywords = [
      "api", "function", "class", "component", "database", "table", "query",
      "endpoint", "schema", "interface", "module", "algorithm", "framework",
      "library", "typescript", "javascript", "python", "react", "node",
      "css", "html", "sql", "json", "xml", "yaml", "docker", "kubernetes",
      "aws", "gcp", "azure", "supabase", "firebase", "graphql", "rest",
    ];
    const techCount = countMatches(text, techKeywords);
    if (techCount > 0) {
      score += Math.min(techCount * 3, 12);
    }

    // Quoted strings indicate exact values
    const quotedStrings = text.match(/"[^"]+"|'[^']+'/g);
    if (quotedStrings && quotedStrings.length > 0) {
      score += Math.min(quotedStrings.length * 3, 9);
    }

    // Vague language penalty
    const vagueWords = [
      "something", "stuff", "things", "maybe", "probably", "sort of",
      "kind of", "whatever", "somehow", "etc", "and so on", "good",
      "nice", "better", "best", "cool", "awesome", "interesting",
    ];
    const vagueCount = countMatches(text, vagueWords);
    if (vagueCount > 0) {
      score -= vagueCount * 5;
      tips.push("Replace vague words like \"something\" or \"stuff\" with precise terms.");
    }

    // Specific instructions (imperative verbs)
    const actionVerbs = [
      "create", "build", "write", "implement", "design", "generate",
      "analyze", "compare", "list", "explain", "convert", "transform",
      "refactor", "optimize", "debug", "fix", "add", "remove", "update",
      "migrate", "test", "validate", "parse", "format", "calculate",
    ];
    const actionCount = countMatches(text, actionVerbs);
    if (actionCount > 0) {
      score += Math.min(actionCount * 3, 12);
    } else {
      tips.push("Use clear action verbs (create, analyze, compare, etc.) to state what you want.");
    }

    score = clamp(score, 0, 100);
    let feedback;
    if (score >= 75) feedback = "Prompt is clear and specific.";
    else if (score >= 50) feedback = "Prompt has some specifics but could be more precise.";
    else feedback = "Prompt is vague. Add concrete details and precise language.";

    return { name: "Specificity", score, feedback, tips };
  }

  // ---------------------------------------------------------------------------
  // 2. Context Engineering Analyzer
  // ---------------------------------------------------------------------------

  function analyzeContextEngineering(text) {
    let score = 20;
    const tips = [];

    // Role / persona assignment
    const roleKeywords = [
      "you are", "act as", "as a", "your role", "pretend you",
      "imagine you", "you're a", "behave as", "role:", "persona:",
    ];
    if (containsAny(text, roleKeywords)) {
      score += 15;
    } else {
      tips.push("Consider assigning a role (e.g., \"You are a senior backend engineer\").");
    }

    // Background / context markers
    const contextMarkers = [
      "background:", "context:", "given that", "assuming", "the situation is",
      "here is the context", "for context", "currently", "we have",
      "our system", "the project", "the codebase", "the requirements",
      "the goal is", "the objective", "the problem is",
    ];
    const contextCount = countMatches(text, contextMarkers);
    if (contextCount > 0) {
      score += Math.min(contextCount * 8, 20);
    } else {
      tips.push("Provide background context about your project, constraints, or situation.");
    }

    // Constraints / boundaries
    const constraintKeywords = [
      "must", "must not", "should", "should not", "do not", "don't",
      "avoid", "only", "ensure", "make sure", "constraint", "requirement",
      "limit", "restriction", "within", "no more than", "at least",
      "at most", "exactly", "between", "without",
    ];
    const constraintCount = countMatches(text, constraintKeywords);
    if (constraintCount > 0) {
      score += Math.min(constraintCount * 4, 16);
    } else {
      tips.push("Specify constraints or boundaries (e.g., \"must be under 500 words\", \"avoid external dependencies\").");
    }

    // Example/sample provided
    const exampleKeywords = [
      "for example", "e.g.", "such as", "like this", "example:",
      "sample:", "here is an example", "for instance",
    ];
    if (containsAny(text, exampleKeywords)) {
      score += 10;
    }

    // Code blocks or structured data
    if (text.includes("```") || text.includes("    ") || text.includes("\t")) {
      score += 8;
    }

    // Audience / target user
    const audienceKeywords = [
      "audience", "target user", "reader", "beginner", "expert",
      "non-technical", "technical", "developer", "end user", "stakeholder",
    ];
    if (containsAny(text, audienceKeywords)) {
      score += 8;
    }

    // Multi-line prompts tend to have more context
    const lineCount = text.split("\n").filter((l) => l.trim().length > 0).length;
    if (lineCount >= 3) score += 5;
    if (lineCount >= 6) score += 5;

    score = clamp(score, 0, 100);
    let feedback;
    if (score >= 75) feedback = "Excellent context provided.";
    else if (score >= 50) feedback = "Decent context, but more background could help.";
    else feedback = "Prompt lacks context. Add roles, constraints, and background info.";

    return { name: "Context Engineering", score, feedback, tips };
  }

  // ---------------------------------------------------------------------------
  // 3. Task Decomposition Analyzer
  // ---------------------------------------------------------------------------

  function analyzeTaskDecomposition(text) {
    let score = 35; // single-task prompts start reasonable
    const tips = [];
    const words = wordCount(text);

    // Numbered / bulleted lists
    const numberedItems = text.match(/(?:^|\n)\s*\d+[.)]\s/g);
    const bulletItems = text.match(/(?:^|\n)\s*[-*]\s/g);
    const listItemCount =
      (numberedItems ? numberedItems.length : 0) +
      (bulletItems ? bulletItems.length : 0);

    if (listItemCount >= 2) {
      score += Math.min(listItemCount * 6, 25);
    } else if (words > 40) {
      tips.push("Break complex requests into numbered steps or bullet points.");
    }

    // Step / phase language
    const stepKeywords = [
      "step 1", "step 2", "first,", "second,", "third,", "then,",
      "next,", "finally,", "after that", "followed by", "phase",
      "stage", "part 1", "part 2", "lastly",
    ];
    const stepCount = countMatches(text, stepKeywords);
    if (stepCount > 0) {
      score += Math.min(stepCount * 6, 20);
    }

    // Multiple sentences suggest some decomposition
    const sentences = sentenceCount(text);
    if (sentences >= 3) score += 5;
    if (sentences >= 5) score += 5;

    // Headings or sections
    const headings = text.match(/(?:^|\n)#+\s|(?:^|\n)[A-Z][A-Za-z\s]+:/gm);
    if (headings && headings.length >= 2) {
      score += 10;
    }

    // Penalty for extremely long single-paragraph text (wall of text)
    const paragraphs = text
      .split(/\n\s*\n/)
      .filter((p) => p.trim().length > 0);
    if (words > 80 && paragraphs.length === 1 && listItemCount === 0) {
      score -= 10;
      tips.push("Long prompts benefit from paragraphs, headers, or lists to separate concerns.");
    }

    // Very short prompts don't need decomposition
    if (words < 15) {
      score = Math.max(score, 50); // don't punish simple asks
    }

    score = clamp(score, 0, 100);
    let feedback;
    if (score >= 75) feedback = "Well-structured with clear sub-tasks.";
    else if (score >= 50) feedback = "Some structure present; consider clearer decomposition.";
    else feedback = "Prompt is a single block. Break it into steps or bullet points.";

    return { name: "Task Decomposition", score, feedback, tips };
  }

  // ---------------------------------------------------------------------------
  // 4. Iteration Quality Analyzer
  // ---------------------------------------------------------------------------

  function analyzeIterationQuality(text) {
    let score = 40; // default for first-turn prompts (no prior context expected)
    const tips = [];

    // References to prior output / conversation
    const iterationKeywords = [
      "previous", "earlier", "above", "last response", "you said",
      "you mentioned", "your output", "your answer", "the result",
      "based on", "building on", "refine", "revise", "improve",
      "modify", "adjust", "change", "update this", "tweak",
      "instead of", "rather than", "not quite", "close but",
      "almost", "keep the", "but change", "also add", "now",
    ];
    const iterCount = countMatches(text, iterationKeywords);
    if (iterCount > 0) {
      score += Math.min(iterCount * 6, 30);
    }

    // Feedback-style phrasing
    const feedbackKeywords = [
      "good but", "this works but", "i like", "i don't like",
      "the issue is", "the problem with", "too verbose", "too short",
      "not enough", "too much", "missing", "incorrect", "wrong",
      "error in", "bug in", "doesn't work", "broken",
    ];
    const feedbackCount = countMatches(text, feedbackKeywords);
    if (feedbackCount > 0) {
      score += Math.min(feedbackCount * 5, 15);
    }

    // Quoting prior output
    if (text.includes("```") || (text.match(/"/g) || []).length >= 4) {
      score += 8;
    }

    // Direction for iteration
    const directionKeywords = [
      "keep", "maintain", "preserve", "same style", "same format",
      "same tone", "more", "less", "shorter", "longer", "simpler",
      "more detailed", "expand on", "elaborate",
    ];
    if (containsAny(text, directionKeywords)) {
      score += 8;
    }

    // First-turn prompts are fine at baseline
    if (iterCount === 0 && feedbackCount === 0) {
      tips.push("If iterating, reference specific parts of prior output to guide refinement.");
    }

    score = clamp(score, 0, 100);
    let feedback;
    if (score >= 75) feedback = "Strong iterative refinement with clear references.";
    else if (score >= 50) feedback = "Reasonable standalone prompt. Iterate by referencing output specifics.";
    else feedback = "Consider referencing prior output when refining results.";

    return { name: "Iteration Quality", score, feedback, tips };
  }

  // ---------------------------------------------------------------------------
  // 5. Token Efficiency Analyzer
  // ---------------------------------------------------------------------------

  function analyzeTokenEfficiency(text) {
    const words = wordCount(text);
    const tokens = estimateTokens(text);
    let score = 60;
    const tips = [];

    // Sweet spot: 15-150 words for most prompts
    if (words >= 10 && words <= 200) {
      score += 15;
    } else if (words < 10) {
      score -= 10;
      tips.push("Prompt may be too terse. Add enough detail for a quality response.");
    } else if (words > 200 && words <= 400) {
      score += 5;
    } else if (words > 400) {
      score -= 10;
      tips.push("Prompt is very long. Consider trimming redundancy or splitting into parts.");
    }

    // Repetition detection
    const sentences = text
      .split(/[.!?]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 10);
    const unique = new Set(sentences);
    if (sentences.length > 2 && unique.size < sentences.length * 0.7) {
      score -= 15;
      tips.push("Remove repeated or near-duplicate sentences to save tokens.");
    }

    // Filler words
    const fillerWords = [
      "basically", "actually", "really", "very", "just", "simply",
      "literally", "honestly", "obviously", "clearly", "definitely",
      "absolutely", "totally", "certainly", "please", "kindly",
      "i was wondering if", "i would like you to", "could you please",
      "would it be possible", "i think maybe",
    ];
    const fillerCount = countMatches(text, fillerWords);
    if (fillerCount > 2) {
      score -= fillerCount * 3;
      tips.push("Remove filler words (\"basically\", \"actually\", \"just\") for tighter prompts.");
    }

    // Information density: unique meaningful words / total words
    const wordsArr = (text.match(WORD_RE) || []).map((w) => w.toLowerCase());
    const stopWords = new Set([
      "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
      "have", "has", "had", "do", "does", "did", "will", "would", "could",
      "should", "may", "might", "shall", "can", "to", "of", "in", "for",
      "on", "with", "at", "by", "from", "as", "into", "about", "it",
      "its", "this", "that", "these", "those", "i", "you", "he", "she",
      "we", "they", "me", "him", "her", "us", "them", "my", "your",
      "and", "or", "but", "if", "not", "no", "so", "up", "out",
    ]);
    const meaningful = wordsArr.filter((w) => !stopWords.has(w) && w.length > 2);
    const uniqueMeaningful = new Set(meaningful);
    if (wordsArr.length > 10) {
      const density = uniqueMeaningful.size / wordsArr.length;
      if (density > 0.5) score += 10;
      else if (density < 0.25) {
        score -= 8;
        tips.push("Increase information density -- too many common/filler words relative to content.");
      }
    }

    score = clamp(score, 0, 100);
    let feedback;
    if (score >= 75) feedback = "Good token efficiency. Prompt is concise and information-dense.";
    else if (score >= 50) feedback = "Acceptable length, but could be tighter.";
    else feedback = "Prompt is either too terse or too verbose. Aim for concise clarity.";

    return { name: "Token Efficiency", score, feedback, tips };
  }

  // ---------------------------------------------------------------------------
  // 6. Output Specification Analyzer
  // ---------------------------------------------------------------------------

  function analyzeOutputSpecification(text) {
    let score = 15;
    const tips = [];

    // Format specification
    const formatKeywords = [
      "format:", "output format", "return as", "respond with", "give me",
      "provide", "in the form of", "as a", "output:", "result should",
      "response should", "answer should", "formatted as", "structured as",
    ];
    const formatCount = countMatches(text, formatKeywords);
    if (formatCount > 0) {
      score += Math.min(formatCount * 8, 20);
    } else {
      tips.push("Specify the desired output format (e.g., \"Return as a JSON object\" or \"Give me a bulleted list\").");
    }

    // Specific format types
    const formatTypes = [
      "json", "csv", "markdown", "table", "list", "bullet", "numbered",
      "paragraph", "code block", "yaml", "xml", "html", "array",
      "object", "dictionary", "key-value",
    ];
    if (containsAny(text, formatTypes)) {
      score += 12;
    }

    // Length / size constraints
    const lengthKeywords = [
      "words", "sentences", "paragraphs", "lines", "characters",
      "brief", "concise", "detailed", "comprehensive", "summary",
      "short", "long", "one-liner", "one paragraph", "500 words",
    ];
    if (containsAny(text, lengthKeywords)) {
      score += 10;
    } else {
      tips.push("Indicate desired length or detail level (e.g., \"in 2-3 paragraphs\", \"brief summary\").");
    }

    // Tone / style
    const toneKeywords = [
      "tone:", "style:", "formal", "informal", "professional", "casual",
      "technical", "simple", "academic", "friendly", "serious",
      "humorous", "persuasive", "objective", "write like",
    ];
    if (containsAny(text, toneKeywords)) {
      score += 10;
    }

    // Examples of desired output
    const exampleKeywords = [
      "example output", "expected output", "should look like",
      "for example", "sample output", "here is what i expect",
      "like this:", "expected result",
    ];
    if (containsAny(text, exampleKeywords)) {
      score += 12;
    }

    // Include / exclude directives
    const includeExclude = [
      "include", "exclude", "omit", "skip", "leave out",
      "make sure to include", "don't include", "without",
    ];
    if (containsAny(text, includeExclude)) {
      score += 8;
    }

    // Structure markers
    const structureKeywords = [
      "section", "header", "title", "introduction", "conclusion",
      "summary", "overview", "breakdown", "outline", "schema",
    ];
    if (containsAny(text, structureKeywords)) {
      score += 8;
    }

    score = clamp(score, 0, 100);
    let feedback;
    if (score >= 75) feedback = "Output expectations are well-defined.";
    else if (score >= 50) feedback = "Some output guidance given. More specifics would help.";
    else feedback = "No clear output format specified. Tell the model what shape you want the answer in.";

    return { name: "Output Specification", score, feedback, tips };
  }

  // ---------------------------------------------------------------------------
  // Main Scoring Function
  // ---------------------------------------------------------------------------

  function scorePrompt(text) {
    if (!text || typeof text !== "string") {
      text = "";
    }
    text = text.trim();

    // Return a meaningful baseline for empty or very short prompts
    if (text.length < 2) {
      return {
        overall: 0,
        dimensions: {
          specificity: { name: "Specificity", score: 0, feedback: "No prompt provided.", tips: [] },
          contextEngineering: { name: "Context Engineering", score: 0, feedback: "No prompt provided.", tips: [] },
          taskDecomposition: { name: "Task Decomposition", score: 0, feedback: "No prompt provided.", tips: [] },
          iterationQuality: { name: "Iteration Quality", score: 0, feedback: "No prompt provided.", tips: [] },
          tokenEfficiency: { name: "Token Efficiency", score: 0, feedback: "No prompt provided.", tips: [] },
          outputSpecification: { name: "Output Specification", score: 0, feedback: "No prompt provided.", tips: [] },
        },
        promptLength: text.length,
        estimatedTokens: 0,
        timestamp: Date.now(),
      };
    }

    const dimensions = {
      specificity: analyzeSpecificity(text),
      contextEngineering: analyzeContextEngineering(text),
      taskDecomposition: analyzeTaskDecomposition(text),
      iterationQuality: analyzeIterationQuality(text),
      tokenEfficiency: analyzeTokenEfficiency(text),
      outputSpecification: analyzeOutputSpecification(text),
    };

    // Weighted overall score
    let overall = 0;
    for (const [key, dim] of Object.entries(dimensions)) {
      overall += dim.score * (WEIGHTS[key] || 0);
    }
    overall = Math.round(clamp(overall, 0, 100));

    return {
      overall,
      dimensions,
      promptLength: text.length,
      estimatedTokens: estimateTokens(text),
      timestamp: Date.now(),
    };
  }

  // ---------------------------------------------------------------------------
  // Quick Tip Generator
  // ---------------------------------------------------------------------------

  function getQuickTip(scoreResult) {
    if (!scoreResult || !scoreResult.dimensions) {
      return "Start by writing a clear, specific prompt.";
    }

    // Find the weakest dimension
    let weakest = null;
    let weakestScore = 101;
    for (const [key, dim] of Object.entries(scoreResult.dimensions)) {
      if (dim.score < weakestScore) {
        weakestScore = dim.score;
        weakest = dim;
      }
    }

    if (weakest && weakest.tips && weakest.tips.length > 0) {
      return weakest.tips[0];
    }

    // Fallback tips by score range
    if (scoreResult.overall >= 80) {
      return "Great prompt! Consider adding examples for even better results.";
    } else if (scoreResult.overall >= 60) {
      return "Solid prompt. Try specifying the exact output format you want.";
    } else if (scoreResult.overall >= 40) {
      return "Add more context, constraints, and specify the output format.";
    } else {
      return "Be more specific: state what you want, the format, and any constraints.";
    }
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  const PromptScorer = { scorePrompt, getQuickTip };

  if (typeof globalThis !== "undefined") {
    globalThis.PromptScorer = PromptScorer;
  }
  if (typeof self !== "undefined") {
    self.PromptScorer = PromptScorer;
  }
})();
