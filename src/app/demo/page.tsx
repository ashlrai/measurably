"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Target,
  Brain,
  Layers,
  RefreshCw,
  Gauge,
  FileText,
  ArrowRight,
  Sparkles,
  RotateCcw,
} from "lucide-react";

interface DimensionScore {
  name: string;
  score: number;
  feedback: string;
  tips: string[];
}

interface PromptScore {
  overall: number;
  dimensions: {
    specificity: DimensionScore;
    contextEngineering: DimensionScore;
    taskDecomposition: DimensionScore;
    iterationQuality: DimensionScore;
    tokenEfficiency: DimensionScore;
    outputSpecification: DimensionScore;
  };
  promptLength: number;
  estimatedTokens: number;
}

const DIMENSION_ICONS: Record<string, React.ReactNode> = {
  specificity: <Target className="w-4 h-4" />,
  contextEngineering: <Brain className="w-4 h-4" />,
  taskDecomposition: <Layers className="w-4 h-4" />,
  iterationQuality: <RefreshCw className="w-4 h-4" />,
  tokenEfficiency: <Gauge className="w-4 h-4" />,
  outputSpecification: <FileText className="w-4 h-4" />,
};

const DIMENSION_LABELS: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

const DIMENSION_COLORS: Record<string, string> = {
  specificity: "#6366f1",
  contextEngineering: "#8b5cf6",
  taskDecomposition: "#10b981",
  iterationQuality: "#f59e0b",
  tokenEfficiency: "#3b82f6",
  outputSpecification: "#ec4899",
};

const EXAMPLE_PROMPTS = [
  {
    label: "Vague prompt",
    text: "Write me some code for a website",
  },
  {
    label: "Good prompt",
    text: `I'm building a React dashboard with TypeScript and Tailwind CSS. I need a reusable BarChart component that:

1. Accepts an array of { label: string, value: number, color?: string } objects
2. Renders horizontal bars with labels on the left and values on the right
3. Scales bars relative to the maximum value
4. Supports an optional "highlighted" prop to emphasize one bar

Please output the component as a single .tsx file with proper TypeScript types. Include a brief usage example in a comment at the bottom.`,
  },
  {
    label: "Great prompt",
    text: `You are an expert TypeScript developer specializing in data visualization. I'm working on Measurably, a Next.js 14 app using Tailwind CSS v4 with CSS custom properties for theming.

Context: We need a radar chart component for displaying 6 scoring dimensions. The existing codebase uses:
- CSS variables: --primary (#6366f1), --card, --foreground, --muted-foreground
- Glass-morphism cards with .glass-card class
- Lucide React for icons

Requirements:
1. SVG-based radar/hexagonal chart component
2. Props: dimensions (Record<string, number> where values are 0-100), size (number), showLabels (boolean)
3. Render a hexagonal grid with 6 axes, labeled with dimension names
4. Fill area should use primary color at 20% opacity, stroke at full opacity
5. Each vertex should have a small dot indicator
6. Animate the filled area on mount using CSS transitions
7. Responsive — the SVG should scale based on container width

Constraints:
- No external charting libraries (pure SVG + React)
- Must work as a Server Component (no useState/useEffect)
- Accessible: include proper ARIA labels and title element

Output format: Single TypeScript React component file. Include the type definitions inline. No default export — use named export.`,

  },
];

// Inline scoring engine for the demo (mirrors the main scoring engine)
function analyzeSpecificity(prompt: string): DimensionScore {
  const vagueWords = /\b(something|stuff|things?|good|nice|cool|great|maybe|probably|sort of|kind of|etc|whatever|somehow|certain|various|basically|just|really|very)\b/gi;
  const vagueMatches = prompt.match(vagueWords) || [];
  const words = prompt.split(/\s+/).length;
  const vagueRatio = vagueMatches.length / Math.max(words, 1);

  const hasNumbers = /\d+/.test(prompt);
  const hasQuotedStrings = /"[^"]+"|'[^']+'|`[^`]+`/.test(prompt);
  const hasTechnicalTerms = /\b(API|function|component|database|endpoint|schema|interface|class|module|config|deploy|query|index|route|middleware|hook|state|prop|param|arg)\b/gi.test(prompt);
  const hasFileRefs = /\.[a-z]{2,4}\b|\/[a-z]+\//gi.test(prompt);
  const hasNamedEntities = /\b[A-Z][a-z]+(?:\.js|\.ts|\.py|\.tsx)?\b/.test(prompt);

  let score = 50;
  score -= vagueRatio * 200;
  if (hasNumbers) score += 10;
  if (hasQuotedStrings) score += 10;
  if (hasTechnicalTerms) score += 15;
  if (hasFileRefs) score += 10;
  if (hasNamedEntities) score += 5;
  if (words < 5) score -= 20;
  if (words > 20 && vagueMatches.length === 0) score += 10;

  score = Math.max(0, Math.min(100, Math.round(score)));

  const tips: string[] = [];
  if (vagueMatches.length > 0) tips.push(`Replace vague words like "${vagueMatches[0]}" with specific terms`);
  if (!hasNumbers) tips.push("Add specific numbers, quantities, or constraints");
  if (!hasTechnicalTerms) tips.push("Use precise technical terminology");
  if (!hasQuotedStrings) tips.push("Quote specific values, names, or examples");

  return {
    name: "Specificity",
    score,
    feedback: score > 70 ? "Your prompt is precise and unambiguous" : score > 40 ? "Your prompt could be more specific" : "Your prompt is too vague — add concrete details",
    tips,
  };
}

function analyzeContext(prompt: string): DimensionScore {
  const contextPatterns = [
    /(?:I'm|I am|we're|we are) (?:working on|building|developing|creating|using)/i,
    /(?:the|our|my) (?:codebase|project|app|application|system|stack|team) (?:uses|has|includes)/i,
    /(?:given|assuming|since|because|context|background):/i,
    /(?:you are|act as|role:|persona:)/i,
    /```[\s\S]*?```/,
    /(?:file|path|directory|folder|repo)[\s:]/i,
    /(?:version|v\d|node|python|react|next|vue)/i,
    /(?:constraint|requirement|must|should not|avoid|don't use)/i,
  ];

  let contextSignals = 0;
  contextPatterns.forEach((p) => {
    if (p.test(prompt)) contextSignals++;
  });

  const hasCodeBlocks = /```[\s\S]*?```/.test(prompt);
  const words = prompt.split(/\s+/).length;
  const hasSubstantialContext = words > 50;

  let score = 20 + contextSignals * 10;
  if (hasCodeBlocks) score += 15;
  if (hasSubstantialContext) score += 10;
  if (words < 10) score -= 15;

  score = Math.max(0, Math.min(100, Math.round(score)));

  const tips: string[] = [];
  if (contextSignals < 2) tips.push("Add background context about your project or goal");
  if (!hasCodeBlocks) tips.push("Include code examples or snippets for reference");
  if (!/(?:you are|act as|role:)/i.test(prompt)) tips.push("Set a role or expertise level for the AI");
  if (!/(?:constraint|must|should not|avoid)/i.test(prompt)) tips.push("Specify constraints or things to avoid");

  return {
    name: "Context Engineering",
    score,
    feedback: score > 70 ? "Excellent context provided" : score > 40 ? "Some context, but could be richer" : "Missing important context — the AI has to guess too much",
    tips,
  };
}

function analyzeDecomposition(prompt: string): DimensionScore {
  const hasNumberedSteps = /(?:^|\n)\s*\d+[\.\)]/m.test(prompt);
  const hasBullets = /(?:^|\n)\s*[-*•]/m.test(prompt);
  const hasSequenceWords = /\b(?:first|then|next|after that|finally|step \d|phase \d)\b/i.test(prompt);
  const hasMultipleParagraphs = (prompt.match(/\n\s*\n/g) || []).length >= 1;
  const hasHeaders = /(?:^|\n)#+\s|(?:^|\n)[A-Z][^.]*:/m.test(prompt);

  const words = prompt.split(/\s+/).length;
  const isComplexRequest = words > 30;
  const sentences = prompt.split(/[.!?]+/).filter((s) => s.trim().length > 0).length;

  let score = 50;
  if (hasNumberedSteps) score += 20;
  if (hasBullets) score += 10;
  if (hasSequenceWords) score += 10;
  if (hasMultipleParagraphs) score += 5;
  if (hasHeaders) score += 10;
  if (isComplexRequest && !hasNumberedSteps && !hasBullets) score -= 20;
  if (sentences === 1 && words > 20) score -= 10;
  if (words < 10) score = 50; // neutral for very short prompts

  score = Math.max(0, Math.min(100, Math.round(score)));

  const tips: string[] = [];
  if (!hasNumberedSteps) tips.push("Break your request into numbered steps");
  if (!hasBullets && !hasNumberedSteps) tips.push("Use bullet points to list requirements");
  if (isComplexRequest && !hasHeaders) tips.push("Add section headers for complex requests");

  return {
    name: "Task Decomposition",
    score,
    feedback: score > 70 ? "Well-structured and decomposed" : score > 40 ? "Could benefit from more structure" : "Break this down into smaller, clearer steps",
    tips,
  };
}

function analyzeIteration(prompt: string): DimensionScore {
  const hasRefinement = /\b(?:instead of|rather than|change .+ to|replace .+ with|keep .+ but|modify|adjust|tweak|update the)\b/i.test(prompt);
  const hasReference = /\b(?:you said|your (?:previous|last)|the output|the result|above|earlier|that code|the response)\b/i.test(prompt);
  const hasTargeted = /\b(?:only change|just (?:the|update|fix)|specifically|the .+ part|line \d|in the .+ section)\b/i.test(prompt);

  // First prompts get neutral score
  let score = 50;
  if (hasRefinement) score += 15;
  if (hasReference) score += 15;
  if (hasTargeted) score += 15;

  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    name: "Iteration Quality",
    score,
    feedback: hasRefinement ? "Good targeted refinement" : "Neutral — this appears to be an initial prompt",
    tips: hasRefinement ? [] : ["When refining, reference specific parts of the previous output", "Make targeted changes rather than rewriting from scratch"],
  };
}

function analyzeEfficiency(prompt: string): DimensionScore {
  const fillerPatterns = /\b(?:please|thank you|thanks|kindly|would you|could you|I would like you to|I was wondering if|it would be great if|I'd appreciate it if)\b/gi;
  const fillerMatches = prompt.match(fillerPatterns) || [];
  const words = prompt.split(/\s+/).length;
  const fillerRatio = fillerMatches.length / Math.max(words, 1);

  const redundantPhrases = /\b(?:basically|essentially|in other words|what I mean is|to put it simply|as I mentioned)\b/gi;
  const redundantMatches = prompt.match(redundantPhrases) || [];

  let score = 70;
  score -= fillerRatio * 300;
  score -= redundantMatches.length * 10;
  if (words > 0 && words < 5) score -= 10;
  if (words > 500) score -= 10;

  score = Math.max(0, Math.min(100, Math.round(score)));

  const tips: string[] = [];
  if (fillerMatches.length > 0) tips.push("Remove unnecessary politeness phrases — be direct");
  if (redundantMatches.length > 0) tips.push("Cut redundant phrasing to be more concise");
  if (words > 500) tips.push("Consider breaking this into multiple focused prompts");

  return {
    name: "Token Efficiency",
    score,
    feedback: score > 70 ? "Concise and information-dense" : score > 40 ? "Some unnecessary padding" : "Too much filler — focus on what matters",
    tips,
  };
}

function analyzeOutputSpec(prompt: string): DimensionScore {
  const hasFormat = /\b(?:in (?:JSON|CSV|markdown|HTML|YAML|XML|table|list|bullet)|format(?:ted)? as|output (?:as|in|format))\b/i.test(prompt);
  const hasLength = /\b(?:\d+ (?:words|sentences|paragraphs|lines|items|points)|brief|concise|detailed|short|comprehensive|under \d+|max(?:imum)? \d+)\b/i.test(prompt);
  const hasStructure = /\b(?:with (?:headers|sections|columns)|include (?:a |an )?(?:title|summary|example|header)|organized (?:by|into))\b/i.test(prompt);
  const hasExamples = /(?:for example|e\.g\.|like this|such as|here's an example|sample:)/i.test(prompt);
  const hasQuality = /\b(?:production[- ]ready|type[- ]safe|accessible|tested|documented|clean|maintainable|performant|optimized|secure)\b/i.test(prompt);
  const hasExplicitOutput = /\b(?:return|output|respond with|give me|generate|produce|create a)\b/i.test(prompt);

  let score = 15;
  if (hasFormat) score += 20;
  if (hasLength) score += 15;
  if (hasStructure) score += 15;
  if (hasExamples) score += 15;
  if (hasQuality) score += 15;
  if (hasExplicitOutput) score += 10;

  score = Math.max(0, Math.min(100, Math.round(score)));

  const tips: string[] = [];
  if (!hasFormat) tips.push("Specify the output format (JSON, markdown, table, etc.)");
  if (!hasLength) tips.push("Add length or size constraints");
  if (!hasExamples) tips.push("Include an example of the desired output");
  if (!hasQuality) tips.push("Define quality criteria (e.g., 'production-ready', 'type-safe')");
  if (!hasStructure) tips.push("Describe the expected structure or organization");

  return {
    name: "Output Specification",
    score,
    feedback: score > 70 ? "Clear output expectations defined" : score > 40 ? "Some output guidance, but could be more explicit" : "The AI has to guess what format/style you want",
    tips,
  };
}

function scorePrompt(prompt: string): PromptScore {
  const dimensions = {
    specificity: analyzeSpecificity(prompt),
    contextEngineering: analyzeContext(prompt),
    taskDecomposition: analyzeDecomposition(prompt),
    iterationQuality: analyzeIteration(prompt),
    tokenEfficiency: analyzeEfficiency(prompt),
    outputSpecification: analyzeOutputSpec(prompt),
  };

  const weights = {
    specificity: 0.2,
    contextEngineering: 0.2,
    taskDecomposition: 0.15,
    iterationQuality: 0.1,
    tokenEfficiency: 0.15,
    outputSpecification: 0.2,
  };

  const overall = Math.round(
    Object.entries(weights).reduce(
      (sum, [key, weight]) =>
        sum + dimensions[key as keyof typeof dimensions].score * weight,
      0
    )
  );

  return {
    overall,
    dimensions,
    promptLength: prompt.length,
    estimatedTokens: Math.ceil(prompt.length / 4),
  };
}

function getScoreColor(score: number): string {
  if (score >= 86) return "#10b981";
  if (score >= 71) return "#22c55e";
  if (score >= 51) return "#eab308";
  if (score >= 31) return "#f97316";
  return "#ef4444";
}

function getScoreLabel(score: number): string {
  if (score >= 86) return "Excellent";
  if (score >= 71) return "Good";
  if (score >= 51) return "Average";
  if (score >= 31) return "Needs Work";
  return "Poor";
}

export default function DemoPage() {
  const [prompt, setPrompt] = useState("");
  const [score, setScore] = useState<PromptScore | null>(null);
  const [animateScore, setAnimateScore] = useState(false);

  function handleScore() {
    if (!prompt.trim()) return;
    setAnimateScore(false);
    const result = scorePrompt(prompt);
    setScore(result);
    setTimeout(() => setAnimateScore(true), 50);
  }

  function loadExample(text: string) {
    setPrompt(text);
    setScore(null);
    setAnimateScore(false);
  }

  return (
    <div className="min-h-screen bg-[var(--background)] relative overflow-hidden">
      {/* Atmospheric gradient background */}
      <div className="absolute inset-0 hero-atmos" />
      <div className="absolute inset-0 grid-pattern opacity-30" />

      {/* Decorative glow orbs */}
      <div className="absolute top-0 left-1/3 w-[500px] h-[500px] bg-[#6366f1]/8 rounded-full blur-3xl animate-drift pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-80 h-80 bg-[#8b5cf6]/6 rounded-full blur-3xl animate-drift pointer-events-none" style={{ animationDelay: '7s' }} />
      <div className="absolute top-1/2 left-0 w-64 h-64 bg-[#10b981]/5 rounded-full blur-3xl animate-drift pointer-events-none" style={{ animationDelay: '12s' }} />

      <div className="relative max-w-6xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8 animate-fade-in">
          <Link href="/" className="flex items-center gap-2">
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect width="32" height="32" rx="8" fill="url(#mg-demo)"/>
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)"/>
              <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)"/>
              <defs><linearGradient id="mg-demo" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#6366f1"/><stop offset="1" stopColor="#8b5cf6"/></linearGradient></defs>
            </svg>
            <span className="font-bold text-[var(--foreground)]">
              Measurably
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href="/auth/signup"
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white text-sm font-medium hover:shadow-lg hover:shadow-indigo-500/25 hover:brightness-110 transition-all"
            >
              Sign Up Free
            </Link>
          </div>
        </div>

        {/* Title */}
        <div className="text-center mb-8 animate-fade-in">
          <h1 className="text-3xl font-bold text-[var(--foreground)] mb-2">
            <Sparkles className="inline-block w-7 h-7 text-[#6366f1] mr-2 -mt-1" />
            Try the Prompt Scorer
          </h1>
          <p className="text-[var(--muted-foreground)]">
            Paste any prompt below to see your AI Effectiveness Score
          </p>
        </div>

        {/* Example prompts */}
        <div className="flex flex-wrap gap-2 justify-center mb-6 animate-fade-in">
          {EXAMPLE_PROMPTS.map((ex) => (
            <button
              key={ex.label}
              onClick={() => loadExample(ex.text)}
              className="px-3 py-1.5 text-xs rounded-full border border-[var(--border)] bg-[var(--card)]/80 backdrop-blur-sm text-[var(--muted-foreground)] hover:border-[var(--primary)] hover:text-[var(--primary)] hover:shadow-md hover:shadow-indigo-500/10 transition-all"
            >
              {ex.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Input */}
          <div className="animate-fade-in">
            <div className="glass-card rounded-2xl p-6 h-full flex flex-col border border-white/10 shadow-xl shadow-indigo-500/5">
              <div className="flex items-center justify-between mb-3">
                <label className="text-sm font-medium text-[var(--foreground)]">
                  Your Prompt
                </label>
                <span className="text-xs text-[var(--muted-foreground)] font-mono">
                  {prompt.length > 0
                    ? `~${Math.ceil(prompt.length / 4)} tokens`
                    : ""}
                </span>
              </div>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Paste or type a prompt here to see how it scores..."
                className="flex-1 min-h-[300px] w-full p-4 rounded-xl border border-[var(--border)] bg-[var(--background)]/80 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500/50 resize-none font-mono text-sm transition-all"
              />
              <div className="flex gap-3 mt-4">
                <button
                  onClick={handleScore}
                  disabled={!prompt.trim()}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white font-medium hover:shadow-lg hover:shadow-indigo-500/25 hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Score This Prompt
                  <ArrowRight className="w-4 h-4" />
                </button>
                {prompt && (
                  <button
                    onClick={() => {
                      setPrompt("");
                      setScore(null);
                    }}
                    className="px-4 py-3 rounded-xl border border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:border-[var(--primary)]/30 transition-all"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Results */}
          <div>
            {score ? (
              <div
                className={`glass-card rounded-2xl p-6 border border-white/10 shadow-xl shadow-indigo-500/5 ${animateScore ? "animate-fade-in" : "opacity-0"}`}
              >
                {/* Overall Score */}
                <div className="text-center mb-6">
                  <div className="relative inline-flex items-center justify-center w-32 h-32 mb-3">
                    <svg
                      className="w-32 h-32 -rotate-90 score-ring-glow"
                      viewBox="0 0 120 120"
                    >
                      <circle
                        cx="60"
                        cy="60"
                        r="52"
                        fill="none"
                        stroke="var(--border)"
                        strokeWidth="8"
                      />
                      <circle
                        cx="60"
                        cy="60"
                        r="52"
                        fill="none"
                        stroke={getScoreColor(score.overall)}
                        strokeWidth="8"
                        strokeLinecap="round"
                        strokeDasharray={`${(score.overall / 100) * 327} 327`}
                        className="transition-all duration-1000 ease-out"
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span
                        className="text-3xl font-bold animate-score-count"
                        style={{ color: getScoreColor(score.overall) }}
                      >
                        {score.overall}
                      </span>
                      <span className="text-xs text-[var(--muted-foreground)]">
                        AES
                      </span>
                    </div>
                  </div>
                  <div
                    className="text-sm font-medium"
                    style={{ color: getScoreColor(score.overall) }}
                  >
                    {getScoreLabel(score.overall)}
                  </div>
                  <div className="text-xs text-[var(--muted-foreground)] mt-1 font-mono">
                    {score.promptLength} chars / ~{score.estimatedTokens} tokens
                  </div>
                </div>

                {/* Dimensions */}
                <div className="space-y-3">
                  {Object.entries(score.dimensions).map(([key, dim], index) => (
                    <div key={key} className="group" style={{ animationDelay: `${index * 100}ms` }}>
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2 text-sm">
                          <span style={{ color: DIMENSION_COLORS[key] }}>
                            {DIMENSION_ICONS[key]}
                          </span>
                          <span className="text-[var(--foreground)] font-medium">
                            {DIMENSION_LABELS[key]}
                          </span>
                        </div>
                        <span
                          className="text-sm font-bold font-mono"
                          style={{ color: getScoreColor(dim.score) }}
                        >
                          {dim.score}
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-[var(--secondary)] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-700 ease-out"
                          style={{
                            width: animateScore ? `${dim.score}%` : '0%',
                            background: `linear-gradient(90deg, ${DIMENSION_COLORS[key]}, ${DIMENSION_COLORS[key]}cc)`,
                            boxShadow: `0 0 8px ${DIMENSION_COLORS[key]}40`,
                          }}
                        />
                      </div>
                      <p className="text-xs text-[var(--muted-foreground)] mt-1">
                        {dim.feedback}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Top Tips */}
                {(() => {
                  const allTips = Object.values(score.dimensions)
                    .flatMap((d) => d.tips)
                    .slice(0, 3);
                  if (allTips.length === 0) return null;
                  return (
                    <div className="mt-6 p-4 rounded-xl bg-[#6366f1]/5 border border-[#6366f1]/10 backdrop-blur-sm">
                      <h3 className="text-sm font-semibold text-[var(--foreground)] mb-2">
                        Top Tips to Improve
                      </h3>
                      <ul className="space-y-1.5">
                        {allTips.map((tip, i) => (
                          <li
                            key={i}
                            className="text-xs text-[var(--muted-foreground)] flex items-start gap-2"
                          >
                            <span className="text-[#6366f1] mt-0.5 font-bold">+</span>
                            {tip}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })()}

                {/* CTA */}
                <div className="mt-6 text-center">
                  <p className="text-xs text-[var(--muted-foreground)] mb-3">
                    Get real-time scoring as you prompt with the Chrome extension
                  </p>
                  <Link
                    href="/auth/signup"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white text-sm font-medium hover:shadow-lg hover:shadow-indigo-500/25 hover:brightness-110 transition-all"
                  >
                    Sign Up & Install
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            ) : (
              <div className="glass-card rounded-2xl p-6 h-full flex items-center justify-center border border-white/10 shadow-xl shadow-indigo-500/5 animate-fade-in">
                <div className="text-center">
                  <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-[#6366f1]/10 to-[#8b5cf6]/10 border border-[#6366f1]/10 flex items-center justify-center animate-float">
                    <Target className="w-8 h-8 text-[var(--primary)]" />
                  </div>
                  <p className="text-[var(--muted-foreground)]">
                    Enter a prompt and click &quot;Score&quot; to see your
                    results
                  </p>
                  <p className="text-xs text-[var(--muted-foreground)] mt-2">
                    Try one of the example prompts above
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
