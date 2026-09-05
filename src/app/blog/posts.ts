import { getDefaultAesWeightPercentage } from "@/lib/scoring/weights";

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  date: string;
  readTime: string;
  category: string;
  content: string;
}

export const posts: BlogPost[] = [
  {
    slug: "what-is-ai-effectiveness-score",
    title: "What Is an AI Effectiveness Score (AES)?",
    description: "The AI Effectiveness Score is a composite metric for structural signals in a prompt. Here's how it works, what it cannot prove, and how to use its feedback.",
    date: "2026-03-08",
    readTime: "5 min",
    category: "Methodology",
    content: `
# What Is an AI Effectiveness Score (AES)?

Everyone uses AI tools now. But how do you know if you're using them *well*?

The AI Effectiveness Score (AES) is a product-defined composite metric from 0-100 that measures structural signals across six dimensions.

## The 6 Dimensions

**1. Specificity (${getDefaultAesWeightPercentage("specificity")}%)** — How precisely you define what you want. "Help me with code" scores low. "Write a TypeScript function called parseCSV that handles quoted fields" scores high.

**2. Context Engineering (${getDefaultAesWeightPercentage("contextEngineering")}%)** — How well you provide background. Error messages, environment details, what you've already tried.

**3. Task Decomposition (${getDefaultAesWeightPercentage("taskDecomposition")}%)** — Whether you break complex problems into steps instead of asking the AI to solve everything at once.

**4. Iteration Quality (${getDefaultAesWeightPercentage("iterationQuality")}%)** — How effectively you refine AI responses. "Try again" scores low. "The function works but doesn't handle empty arrays — return an empty object for that case" scores high.

**5. Token Efficiency (${getDefaultAesWeightPercentage("tokenEfficiency")}%)** — Conciseness without sacrificing clarity. No filler words, no unnecessary preamble.

**6. Output Specification (${getDefaultAesWeightPercentage("outputSpecification")}%)** — Whether you define the format, structure, and style of the response you want.

## Why Does It Matter?

Clear context, constraints, and output requirements can make an AI request easier to execute. AES makes those structural habits visible; it is not a guarantee of response quality.

A consistent heuristic can make changes in prompt structure easier to see. AES gives you a number, a breakdown, and coaching cues to consider; the model response remains the real test.

## How Scoring Works

Baseline scoring happens **on your device** using deterministic heuristic analysis. The current hardened browser developer preview keeps automatic measurement local and excludes prompt bodies from score sync. A direct checksummed ZIP is available for unpacked installation; it is not a browser-store release. Separately invoked web AI features have an explicit provider boundary described in the privacy policy.

## What's a Good Score?

- **80+**: The scorer detected most of its preferred structural signals.
- **60-79**: Several structural signals are present, with identifiable gaps.
- **40-59**: The request leaves multiple dimensions underspecified.
- **Below 40**: The scorer found few of its expected context, structure, or output cues.

These bands describe the current scoring model, not validated tiers of human skill or guaranteed model outcomes.
    `,
  },
  {
    slug: "context-engineering-guide",
    title: "Context Engineering: A Practical AI Habit",
    description: "Context engineering makes relevant background, constraints, and evidence explicit. Here's a practical guide to providing more useful context in your AI prompts.",
    date: "2026-03-06",
    readTime: "7 min",
    category: "Skills",
    content: `
# Context Engineering: A Practical AI Habit

Prompt engineering is not only about wording. **Context engineering** is the practice of providing relevant background information so a model can interpret the request with fewer hidden assumptions.

## What Is Context Engineering?

Context engineering is the practice of deliberately curating the information you give to an AI model. It's not about cramming everything in — it's about including **the right things** and excluding noise.

## The Context Checklist

Before sending a prompt, ask yourself if you've included:

### 1. What You're Working With
- Language, framework, and version
- Relevant code snippets (not your entire codebase)
- Database schema or API structure
- Environment details (Node 20, macOS, Docker, etc.)

### 2. What's Going Wrong
- Full error messages (copy-paste, don't paraphrase)
- What you expected to happen vs. what actually happened
- Steps to reproduce

### 3. What You've Already Tried
- Solutions you've attempted and why they didn't work
- Stack Overflow answers that were close but not quite right
- Relevant documentation you've read

### 4. What Constraints Matter
- Performance requirements
- Backward compatibility needs
- Team conventions or style guides
- Dependencies you can't change

## Bad Context vs. Good Context

**Bad:** "My React app is broken, fix it"

**Good:** "I'm getting a TypeScript error TS2345 in my Next.js 16 app (React 19, TypeScript 5.7). The error occurs when passing a 'user' prop to my ProfileCard server component. Here's the component [code], the parent [code], and the full error. I've tried adding 'use client' but that breaks the data fetching."

The second prompt exposes more of the evidence needed to diagnose the issue. The first leaves important questions unanswered; the exact response still depends on the model, task, and supplied evidence.

## The ROI of Good Context

Higher Context Engineering scores mean the heuristic detected more environment details, constraints, examples, or prior-attempt information. Whether that improves a particular model response still depends on the task and model, so treat the score as a diagnostic cue rather than an outcome guarantee.
    `,
  },
  {
    slug: "privacy-first-ai-tracking",
    title: "Why We Built Measurably Privacy-First",
    description: "Your AI prompts contain sensitive information. Here is how Measurably keeps automatic measurement local and separates explicit AI actions.",
    date: "2026-03-04",
    readTime: "4 min",
    category: "Engineering",
    content: `
# Why We Built Measurably Privacy-First

Your AI prompts contain some of the most sensitive information in your workflow: proprietary code, business logic, customer data references, and strategic thinking. Any tool that wants to analyze your prompts needs to handle that data with extreme care.

We chose a local-first baseline: **automatic measurement runs on your device and sync excludes prompt bodies**. Explicitly saved content and explicitly invoked AI features have separate, disclosed boundaries.

## How It Works

In the hardened extension developer preview, the intended per-prompt flow is:

1. **Captures** the prompt text in the browser tab
2. **Scores** it locally using our deterministic heuristic engine
3. **Displays** your score in a non-intrusive badge
4. **Syncs** only numeric scores and metadata to the cloud

Step 4 sends data like: \`{ score: 72, dimensions: { specificity: 85, context: 68, ... }, tool: "claude", timestamp: "..." }\`

It does **not** send: your prompt text, any code you pasted, any error messages, or any response text.

## Why Not Use AI to Score?

We could get more nuanced scores by sending prompts to an AI model for analysis. We deliberately chose not to for three reasons:

1. **Privacy**: Sending prompts to another AI service defeats the purpose
2. **Responsiveness**: Baseline scoring avoids a model-provider network request; actual runtime varies by device, browser, and prompt length
3. **Cost**: On-device scoring is free; API calls add up fast

Our heuristic engine isn't perfect — it can't understand semantic meaning the way an LLM can. But it evaluates useful structural and syntactic prompt signals without sending the prompt to an LLM for baseline scoring.

## What Data Reaches the Cloud

- Numeric dimension scores (6 numbers, each 0-100)
- Overall AES score (1 number)
- Which tool was used (e.g., "chatgpt", "claude")
- Prompt length in characters and estimated tokens
- Timestamp

In the hardened browser developer preview, only these derived fields are eligible for optional cloud sync after secure pairing is restored. Separate, user-invoked web AI and template workflows may process prompt text transiently as described in the main privacy policy.

## Verification

The extension is available as a checksummed developer-preview archive loaded unpacked in Chromium browsers. The repository remains private and unlicensed; any future community source release is gated on an approved license, governance, and verified release artifacts.
    `,
  },
  {
    slug: "prompt-scoring-dimensions-explained",
    title: "The 6 Prompt Scoring Dimensions, Explained",
    description: "A detailed walkthrough of each AES structural-signal dimension with examples, scoring criteria, and coaching cues.",
    date: "2026-03-02",
    readTime: "8 min",
    category: "Methodology",
    content: `
# The 6 Prompt Scoring Dimensions, Explained

The AI Effectiveness Score isn't a black box. It's built from 6 independently tracked dimensions, each detecting a defined prompt-structure signal. Here's what each one measures and how to change that signal.

## 1. Specificity (${getDefaultAesWeightPercentage("specificity")}% weight)

**What it measures:** How precisely you define what you want.

**High-scoring signals:**
- Named technologies ("TypeScript", "PostgreSQL", "Next.js 16")
- Defined input/output types ("takes a string, returns an array of objects")
- Measurable criteria ("under 500ms response time")
- Constraints and boundaries ("must work with Node 20+")

**Quick win:** Replace every instance of "some" and "stuff" with specific terms.

## 2. Context Engineering (${getDefaultAesWeightPercentage("contextEngineering")}% weight)

**What it measures:** How well you provide background information.

**High-scoring signals:**
- Role assignment ("You are a senior backend engineer")
- Relevant code or error messages
- Environment details
- What you've already tried

**Quick win:** Always include the error message, stack trace, or relevant code when debugging.

## 3. Task Decomposition (${getDefaultAesWeightPercentage("taskDecomposition")}% weight)

**What it measures:** Whether you break complex work into steps.

**High-scoring signals:**
- Numbered steps or bullet points
- Sequential language ("First... Then... Finally...")
- Focused scope (one concern per prompt)
- Building on previous steps

**Quick win:** If your prompt is more than 3 sentences, add structure with numbers or bullets.

## 4. Iteration Quality (${getDefaultAesWeightPercentage("iterationQuality")}% weight)

**What it measures:** How effectively you refine AI responses.

**High-scoring signals:**
- Specific references to prior output ("The function works but...")
- Clear keep/change instructions ("Keep the recursive approach, but fix the edge case")
- Quoted sections from prior responses
- Targeted follow-up questions

**Quick win:** Never say "try again." Instead, say exactly what was wrong and what to preserve.

## 5. Token Efficiency (${getDefaultAesWeightPercentage("tokenEfficiency")}% weight)

**What it measures:** Conciseness without sacrificing clarity.

**High-scoring signals:**
- High information density (no filler words)
- No unnecessary preamble ("I was wondering if you could maybe...")
- Appropriate length for the task
- No restating information the AI already has

**Quick win:** Delete the first sentence of your prompt. If nothing is lost, it was filler.

## 6. Output Specification (${getDefaultAesWeightPercentage("outputSpecification")}% weight)

**What it measures:** How clearly you define the response format.

**High-scoring signals:**
- Format type ("Return as JSON", "Format as a markdown table")
- Length constraints ("In 2-3 paragraphs")
- Structure ("Include sections for: Overview, Implementation, Testing")
- Tone and audience ("Explain for a non-technical PM")

**Quick win:** End every prompt with one sentence about what format you want the answer in.

---

## Putting It Together

You do not need to score 100 on every dimension. Use the weakest dimensions as review prompts, then judge the actual model output against your task. A dimension change affects the composite only according to that dimension's published weight.

Start tracking with Measurably to see your personal dimension breakdown and get targeted coaching tips.
    `,
  },
];

export function getPostBySlug(slug: string): BlogPost | undefined {
  return posts.find(p => p.slug === slug);
}
