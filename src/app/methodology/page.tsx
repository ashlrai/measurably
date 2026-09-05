import Link from "next/link";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Target, Layers, RefreshCw, Coins, FileOutput } from "lucide-react";
import { getDefaultAesWeightPercentage } from "@/lib/scoring/weights";

export const metadata: Metadata = {
  title: "AES Methodology — The 6 Dimensions of AI Effectiveness",
  description:
    "Learn how the deterministic AI Effectiveness Score (AES) measures prompt structure across six dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification.",
  alternates: {
    canonical: "https://measurably.dev/methodology",
  },
};

const dimensions = [
  {
    name: "Specificity",
    icon: Target,
    weight: `${getDefaultAesWeightPercentage("specificity")}%`,
    color: "#0d9488",
    description:
      "How precisely you define what you want. Vague prompts like 'help me with code' score low. Specific prompts that name the language, framework, function signature, and expected behavior score high.",
    lowExample: "Help me write a function",
    highExample:
      "Write a TypeScript function called `parseCSV` that takes a string of comma-separated values with a header row and returns an array of objects where keys are the header names and values are the corresponding row data. Handle quoted fields containing commas.",
    signals: [
      "Names specific technologies, frameworks, or tools",
      "Defines input/output types or formats",
      "States measurable success criteria",
      "Includes constraints and boundaries",
    ],
  },
  {
    name: "Context Engineering",
    icon: Layers,
    weight: `${getDefaultAesWeightPercentage("contextEngineering")}%`,
    color: "#14b8a6",
    description:
      "How well you provide the background information the AI needs to give a useful response. This includes relevant code, error messages, environment details, and what you've already tried.",
    lowExample: "My app is broken, fix it",
    highExample:
      "I'm getting a TypeScript error TS2345 in my Next.js 16 app when passing props to a Server Component. Here's the component code [code], the parent [code], and the full error. I've tried adding 'use client' but that breaks the data fetching.",
    signals: [
      "Includes relevant code snippets or error messages",
      "Describes the environment and setup",
      "Mentions what's already been tried",
      "Provides business context or user requirements",
    ],
  },
  {
    name: "Task Decomposition",
    icon: Layers,
    weight: `${getDefaultAesWeightPercentage("taskDecomposition")}%`,
    color: "#06b6d4",
    description:
      "Whether a complex request is separated into manageable steps instead of asking the AI to solve everything at once. A well-decomposed prompt gives the model a narrower, more explicit unit of work.",
    lowExample: "Build me a full e-commerce site with payments, auth, inventory, and email notifications",
    highExample:
      "Let's build this in steps. First, create the database schema for products with these fields: name, price, description, stock_count, category. Use Supabase and include the migration SQL.",
    signals: [
      "Breaks large tasks into sequential steps",
      "Focuses each prompt on a single concern",
      "References previous steps or builds on prior work",
      "Uses numbered lists or clear ordering",
    ],
  },
  {
    name: "Iteration Quality",
    icon: RefreshCw,
    weight: `${getDefaultAesWeightPercentage("iterationQuality")}%`,
    color: "#22d3ee",
    description:
      "How effectively you refine and build on AI responses through follow-up prompts. Great iterators don't just say 'try again' — they explain what was wrong, what to keep, and what to change.",
    lowExample: "That's wrong, try again",
    highExample:
      "The function works but has two issues: (1) it doesn't handle the edge case where the input array is empty — it should return an empty object, and (2) the variable naming is inconsistent — use camelCase throughout. Keep the recursive approach, that's good.",
    signals: [
      "Identifies specific issues in prior responses",
      "States what to keep vs. what to change",
      "Provides additional context discovered during iteration",
      "Asks targeted follow-up questions",
    ],
  },
  {
    name: "Token Efficiency",
    icon: Coins,
    weight: `${getDefaultAesWeightPercentage("tokenEfficiency")}%`,
    color: "#0d9488",
    description:
      "How concisely you communicate your intent without sacrificing clarity. Token-efficient prompts avoid unnecessary filler, repetition, and irrelevant information while remaining complete enough to get good results.",
    lowExample:
      "I was wondering if you could maybe help me with something. So basically what I need is, like, a way to sort a list of numbers. I know there are many ways to do this but I'm not sure which one would be best. Can you help?",
    highExample:
      "Implement quicksort in Python for a list of integers. Optimize for average-case performance. Include type hints.",
    signals: [
      "High information density per token",
      "No filler words or unnecessary preamble",
      "Avoids restating information the AI already has",
      "Appropriate length — not too short, not padded",
    ],
  },
  {
    name: "Output Specification",
    icon: FileOutput,
    weight: `${getDefaultAesWeightPercentage("outputSpecification")}%`,
    color: "#14b8a6",
    description:
      "How clearly you define what format, structure, and style you want in the AI's response. Without output specification, you get whatever the AI defaults to — which may not be what you need.",
    lowExample: "Explain React hooks",
    highExample:
      "Explain the useState and useEffect hooks in React. Format as a comparison table with columns: Hook, Purpose, When to Use, Common Pitfalls. Keep each cell under 20 words. Add a code example for each after the table.",
    signals: [
      "Specifies output format (table, list, code, prose)",
      "Defines length or detail level",
      "Requests specific structure (headings, sections)",
      "States the intended audience or tone",
    ],
  },
];

export default async function MethodologyPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: "The 6 Dimensions of AI Effectiveness — AES Methodology",
    description:
      "A deterministic framework for measuring prompt structure consistently across six dimensions.",
    author: {
      "@type": "Organization",
      name: "Measurably",
      url: "https://measurably.dev",
    },
    publisher: {
      "@type": "Organization",
      name: "Measurably",
      url: "https://measurably.dev",
    },
    datePublished: "2026-03-08",
    dateModified: "2026-09-03",
  };

  return (
    <div className="min-h-screen bg-[var(--background)] relative overflow-hidden">
      <script
        nonce={nonce}
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <div className="absolute inset-0 hero-atmos opacity-30" />

      {/* Nav */}
      <nav className="sticky top-0 z-50 border-b border-[var(--border)]" style={{ background: "color-mix(in srgb, var(--background) 80%, transparent)", backdropFilter: "blur(16px)" }}>
        <div className="max-w-4xl mx-auto flex items-center justify-between px-6 h-14">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none">
              <rect width="32" height="32" rx="8" fill="url(#mg-meth)" />
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <defs><linearGradient id="mg-meth" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
            </svg>
            Measurably
          </Link>
          <Link href="/auth/signup" className="text-xs px-4 py-2 rounded-lg bg-[var(--primary)] text-white font-medium hover:brightness-110 transition-all">
            Get Started Free
          </Link>
        </div>
      </nav>

      <div className="relative max-w-4xl mx-auto px-6 py-16">
        {/* Header */}
        <div className="mb-16 animate-fade-in">
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--primary)] font-medium mb-4">
            Methodology
          </p>
          <h1 className="text-4xl font-bold text-[var(--foreground)] mb-4 leading-tight">
            The 6 Dimensions of<br />AI Effectiveness
          </h1>
          <p className="text-lg text-[var(--muted-foreground)] max-w-2xl leading-relaxed">
            The AI Effectiveness Score (AES) is a composite metric from 0-100 that measures structural signals in a prompt. It is calculated from six explicitly defined dimensions. The current validation establishes deterministic behavior on test fixtures; it does not prove causal improvement in model outcomes or human productivity.
          </p>
        </div>

        {/* Score overview */}
        <div className="glass-card rounded-2xl p-8 mb-16 animate-fade-in delay-100">
          <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4">
            How AES is Calculated
          </h2>
          <p className="text-sm text-[var(--muted-foreground)] mb-6 leading-relaxed">
            Baseline scoring runs <strong className="text-[var(--foreground)]">entirely on your device</strong>, producing a 0-100 score across all six dimensions. Raw prompt text is not included in analytics or sync. If you explicitly invoke an AI feature, the requested text crosses the provider boundary described in our privacy policy. The dimension scores are weighted and combined into a single AES:
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {dimensions.map((d) => (
              <div key={d.name} className="rounded-xl p-3 text-center" style={{ background: `${d.color}08`, border: `1px solid ${d.color}20` }}>
                <p className="text-xl font-bold" style={{ color: d.color }}>{d.weight}</p>
                <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] mt-1">{d.name}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-[var(--muted-foreground)] mt-4">
            Weights are product-defined defaults used consistently by the current scorer. They are not presented as a validated causal ranking of model-output quality.
          </p>
        </div>

        {/* Dimension deep dives */}
        <div className="space-y-12">
          {dimensions.map((dim, idx) => {
            const Icon = dim.icon;
            const delays = ["delay-100", "delay-200", "delay-300", "delay-400", "delay-500", "delay-600"];
            return (
              <article key={dim.name} className={`glass-card rounded-2xl overflow-hidden animate-fade-in ${delays[idx]}`} id={dim.name.toLowerCase().replace(/\s+/g, "-")}>
                <div className="h-1" style={{ background: `linear-gradient(90deg, ${dim.color}, ${dim.color}88, transparent)` }} />
                <div className="p-8">
                  {/* Header */}
                  <div className="flex items-start gap-4 mb-6">
                    <div className="h-12 w-12 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${dim.color}15` }}>
                      <Icon className="h-6 w-6" style={{ color: dim.color }} />
                    </div>
                    <div>
                      <div className="flex items-center gap-3 mb-1">
                        <h2 className="text-xl font-bold text-[var(--foreground)]">{dim.name}</h2>
                        <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ background: `${dim.color}15`, color: dim.color }}>
                          {dim.weight} weight
                        </span>
                      </div>
                      <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{dim.description}</p>
                    </div>
                  </div>

                  {/* Examples */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
                    <div className="rounded-xl p-4 bg-red-500/5 ring-1 ring-red-500/10">
                      <p className="text-[10px] uppercase tracking-wider text-red-400/70 font-medium mb-2">Low Score Example</p>
                      <p className="text-sm text-[var(--muted-foreground)] italic">&ldquo;{dim.lowExample}&rdquo;</p>
                    </div>
                    <div className="rounded-xl p-4 bg-emerald-500/5 ring-1 ring-emerald-500/10">
                      <p className="text-[10px] uppercase tracking-wider text-emerald-400/70 font-medium mb-2">High Score Example</p>
                      <p className="text-sm text-[var(--muted-foreground)] italic">&ldquo;{dim.highExample}&rdquo;</p>
                    </div>
                  </div>

                  {/* Signals */}
                  <div>
                    <p className="text-xs uppercase tracking-wider text-[var(--muted-foreground)] font-medium mb-3">What We Look For</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {dim.signals.map((signal) => (
                        <div key={signal} className="flex items-start gap-2 text-sm text-[var(--muted-foreground)]">
                          <span className="h-1.5 w-1.5 rounded-full mt-1.5 shrink-0" style={{ background: dim.color }} />
                          {signal}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {/* CTA */}
        <div className="mt-16 text-center animate-fade-in">
          <div className="glass-card rounded-2xl p-10 inline-block">
            <h2 className="text-2xl font-bold text-[var(--foreground)] mb-3">
              Ready to measure your AI effectiveness?
            </h2>
            <p className="text-sm text-[var(--muted-foreground)] mb-6 max-w-md mx-auto">
              Try the local scorer now, or install the checksummed browser developer preview. Signed desktop packages remain gated on platform acceptance.
            </p>
            <div className="flex items-center justify-center gap-3">
              <Link
                href="/download"
                className="px-6 py-3 rounded-xl border border-[var(--primary)] text-[var(--primary)] font-medium text-sm hover:bg-[var(--primary)]/10 transition-all"
              >
                Browser Preview
              </Link>
              <Link
                href="/auth/signup"
                className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white font-medium text-sm hover:shadow-lg hover:shadow-teal-500/25 transition-all"
              >
                Get Started Free
              </Link>
              <Link
                href="/demo"
                className="px-6 py-3 rounded-xl border border-[var(--border)] text-[var(--foreground)] font-medium text-sm hover:bg-[var(--secondary)] transition-all"
              >
                Try the Demo
              </Link>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-16 pt-8 border-t border-[var(--border)]/40 text-center">
          <p className="text-xs text-[var(--muted-foreground)]">
            &copy; {new Date().getFullYear()} Measurably by AshlrAI. All rights reserved.
          </p>
        </div>
      </div>
    </div>
  );
}
