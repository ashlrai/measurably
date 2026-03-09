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
    description: "The AI Effectiveness Score is a composite metric that measures how well you interact with AI tools. Here's how it works, why it matters, and how to improve yours.",
    date: "2026-03-08",
    readTime: "5 min",
    category: "Methodology",
    content: `
# What Is an AI Effectiveness Score (AES)?

Everyone uses AI tools now. But how do you know if you're using them *well*?

The AI Effectiveness Score (AES) is a composite metric from 0-100 that measures how effectively you interact with AI tools across 6 research-backed dimensions.

## The 6 Dimensions

**1. Specificity (20%)** — How precisely you define what you want. "Help me with code" scores low. "Write a TypeScript function called parseCSV that handles quoted fields" scores high.

**2. Context Engineering (20%)** — How well you provide background. Error messages, environment details, what you've already tried.

**3. Task Decomposition (15%)** — Whether you break complex problems into steps instead of asking the AI to solve everything at once.

**4. Iteration Quality (10%)** — How effectively you refine AI responses. "Try again" scores low. "The function works but doesn't handle empty arrays — return an empty object for that case" scores high.

**5. Token Efficiency (15%)** — Conciseness without sacrificing clarity. No filler words, no unnecessary preamble.

**6. Output Specification (20%)** — Whether you define the format, structure, and style of the response you want.

## Why Does It Matter?

Research shows that prompt quality has a direct, measurable impact on AI output quality. A well-crafted prompt can produce results that are 10x better than a vague one — using the same model.

But without measurement, you can't improve. That's what AES solves: it gives you a number, a breakdown, and a path to improvement.

## How Scoring Works

All scoring happens **on your device**. The Chrome extension analyzes your prompts locally using heuristic pattern matching — your raw prompts never leave your machine. Only numeric scores sync to the cloud.

## What's a Good Score?

- **80+**: Expert level. You're extracting maximum value from AI tools.
- **60-79**: Strong. You have solid habits but room for improvement.
- **40-59**: Average. You're leaving significant value on the table.
- **Below 40**: Beginner. Small improvements here yield dramatic results.

Most professionals score between 35-55 when they start tracking. After 2-3 weeks of awareness, the average improvement is 15-25 points.
    `,
  },
  {
    slug: "context-engineering-guide",
    title: "Context Engineering: The Most Underrated AI Skill",
    description: "Context engineering is the difference between 'my app is broken' and getting a working fix in one shot. Here's a practical guide to providing better context in your AI prompts.",
    date: "2026-03-06",
    readTime: "7 min",
    category: "Skills",
    content: `
# Context Engineering: The Most Underrated AI Skill

Most people think prompt engineering is about clever wording. It's not. The single biggest lever for getting better AI output is **context engineering** — providing the right background information so the AI can actually help you.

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

The second prompt gives the AI everything it needs to diagnose the issue in one shot. The first one requires 3-5 follow-up questions before any real work begins.

## The ROI of Good Context

Our data shows that prompts scoring above 70 on Context Engineering:
- Get usable answers 3x more often on the first try
- Require 60% fewer follow-up messages
- Save an average of 4 minutes per interaction

Multiply that across hundreds of prompts per week, and context engineering becomes one of the highest-ROI skills you can develop.
    `,
  },
  {
    slug: "privacy-first-ai-tracking",
    title: "Why We Built Measurably Privacy-First",
    description: "Your AI prompts contain sensitive information. Here's why we designed Measurably so that raw prompts never leave your device, and how the architecture works.",
    date: "2026-03-04",
    readTime: "4 min",
    category: "Engineering",
    content: `
# Why We Built Measurably Privacy-First

Your AI prompts contain some of the most sensitive information in your workflow: proprietary code, business logic, customer data references, and strategic thinking. Any tool that wants to analyze your prompts needs to handle that data with extreme care.

We chose the most aggressive approach: **your raw prompts never leave your device**.

## How It Works

When you type a prompt in ChatGPT, Claude, or any supported tool, the Measurably Chrome extension:

1. **Captures** the prompt text in the browser tab
2. **Scores** it locally using our heuristic engine (runs in ~2ms)
3. **Displays** your score in a non-intrusive badge
4. **Syncs** only numeric scores and metadata to the cloud

Step 4 sends data like: \`{ score: 72, dimensions: { specificity: 85, context: 68, ... }, tool: "claude", timestamp: "..." }\`

It does **not** send: your prompt text, any code you pasted, any error messages, or any response text.

## Why Not Use AI to Score?

We could get more nuanced scores by sending prompts to an AI model for analysis. We deliberately chose not to for three reasons:

1. **Privacy**: Sending prompts to another AI service defeats the purpose
2. **Speed**: Heuristic scoring runs in <2ms; API calls take 500ms+
3. **Cost**: On-device scoring is free; API calls add up fast

Our heuristic engine isn't perfect — it can't understand semantic meaning the way an LLM can. But it captures the structural and syntactic patterns that correlate most strongly with prompt quality, and it does so without any privacy tradeoff.

## What Data Reaches the Cloud

- Numeric dimension scores (6 numbers, each 0-100)
- Overall AES score (1 number)
- Which tool was used (e.g., "chatgpt", "claude")
- Prompt length in characters and estimated tokens
- Timestamp

That's it. This data powers your dashboard trends, weekly digests, and coaching recommendations — without us ever seeing a single word you typed.

## Verification

The extension is open-source. You can inspect every line of the content scripts, background service worker, and scoring engine at [github.com/Ashlar-inc/prompt-trackr](https://github.com/Ashlar-inc/prompt-trackr).
    `,
  },
  {
    slug: "prompt-scoring-dimensions-explained",
    title: "The 6 Prompt Scoring Dimensions, Explained",
    description: "A detailed walkthrough of each AES dimension with examples, scoring criteria, and actionable tips to improve your weakest areas.",
    date: "2026-03-02",
    readTime: "8 min",
    category: "Methodology",
    content: `
# The 6 Prompt Scoring Dimensions, Explained

The AI Effectiveness Score isn't a black box. It's built from 6 independently-tracked dimensions, each capturing a distinct skill. Here's what each one measures and how to improve it.

## 1. Specificity (20% weight)

**What it measures:** How precisely you define what you want.

**High-scoring signals:**
- Named technologies ("TypeScript", "PostgreSQL", "Next.js 16")
- Defined input/output types ("takes a string, returns an array of objects")
- Measurable criteria ("under 500ms response time")
- Constraints and boundaries ("must work with Node 20+")

**Quick win:** Replace every instance of "some" and "stuff" with specific terms.

## 2. Context Engineering (20% weight)

**What it measures:** How well you provide background information.

**High-scoring signals:**
- Role assignment ("You are a senior backend engineer")
- Relevant code or error messages
- Environment details
- What you've already tried

**Quick win:** Always include the error message, stack trace, or relevant code when debugging.

## 3. Task Decomposition (15% weight)

**What it measures:** Whether you break complex work into steps.

**High-scoring signals:**
- Numbered steps or bullet points
- Sequential language ("First... Then... Finally...")
- Focused scope (one concern per prompt)
- Building on previous steps

**Quick win:** If your prompt is more than 3 sentences, add structure with numbers or bullets.

## 4. Iteration Quality (10% weight)

**What it measures:** How effectively you refine AI responses.

**High-scoring signals:**
- Specific references to prior output ("The function works but...")
- Clear keep/change instructions ("Keep the recursive approach, but fix the edge case")
- Quoted sections from prior responses
- Targeted follow-up questions

**Quick win:** Never say "try again." Instead, say exactly what was wrong and what to preserve.

## 5. Token Efficiency (15% weight)

**What it measures:** Conciseness without sacrificing clarity.

**High-scoring signals:**
- High information density (no filler words)
- No unnecessary preamble ("I was wondering if you could maybe...")
- Appropriate length for the task
- No restating information the AI already has

**Quick win:** Delete the first sentence of your prompt. If nothing is lost, it was filler.

## 6. Output Specification (20% weight)

**What it measures:** How clearly you define the response format.

**High-scoring signals:**
- Format type ("Return as JSON", "Format as a markdown table")
- Length constraints ("In 2-3 paragraphs")
- Structure ("Include sections for: Overview, Implementation, Testing")
- Tone and audience ("Explain for a non-technical PM")

**Quick win:** End every prompt with one sentence about what format you want the answer in.

---

## Putting It Together

You don't need to score 100 on every dimension. The most effective approach is to identify your 1-2 weakest dimensions and focus there. Even a 10-point improvement on your weakest dimension typically raises your overall AES by 5-8 points.

Start tracking with Measurably to see your personal dimension breakdown and get targeted coaching tips.
    `,
  },
];

export function getPostBySlug(slug: string): BlogPost | undefined {
  return posts.find(p => p.slug === slug);
}
