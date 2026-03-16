"use client";

import { useState, useCallback, useEffect, useMemo } from "react";
import {
  Sparkles,
  ArrowRight,
  Copy,
  History,
  Check,
  Loader2,
  Zap,
  Lock,
  Trash2,
  ChevronDown,
  FlaskConical,
  Lightbulb,
} from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import { useAuth } from "@/components/auth-provider";
import { useSubscriptionTier } from "@/hooks/use-subscription-tier";
import { hasAccess } from "@/lib/stripe/gates";
import { redirectToCheckout } from "@/lib/stripe/checkout";
import { scorePrompt } from "@/lib/scoring/engine";
import { createBrowserClient } from "@/lib/supabase/client";
import type { PromptScore, DimensionKey } from "@/lib/scoring/types";
import { FadeIn } from "@/components/ui/fade-in";
import { getTopCoachingTips } from "@/lib/coaching/tips";
import type { CoachingTip } from "@/lib/coaching/types";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface Improvement {
  id: string;
  original_text: string;
  improved_text: string;
  original_score: number;
  improved_score: number;
  original_dimensions: Record<string, number>;
  improved_dimensions: Record<string, number>;
  created_at: string;
}

interface AiScoreResponse {
  overall: number;
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
  feedback?: string;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const DIMENSION_LABELS: Record<DimensionKey, string> = {
  specificity: "Specificity",
  contextEngineering: "Context",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Spec",
};

const DIMENSION_EXPLANATIONS: Record<DimensionKey, { up: string; down: string }> = {
  specificity: {
    up: "Added concrete details, framework names, or version numbers",
    down: "Became more generic or lost specific references",
  },
  contextEngineering: {
    up: "Included project background, constraints, or relevant context",
    down: "Lost contextual information",
  },
  taskDecomposition: {
    up: "Broke the task into clear, actionable steps",
    down: "Task structure became less organized",
  },
  iterationQuality: {
    up: "Added refinement instructions or follow-up guidance",
    down: "Lost iterative improvement cues",
  },
  tokenEfficiency: {
    up: "Made the prompt more concise without losing meaning",
    down: "Added unnecessary verbosity",
  },
  outputSpecification: {
    up: "Specified desired output format, structure, or constraints",
    down: "Output requirements became less clear",
  },
};

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
      {children}
    </p>
  );
}

function dimensionsToRecord(score: PromptScore): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of Object.keys(score.dimensions) as DimensionKey[]) {
    result[key] = score.dimensions[key].score;
  }
  return result;
}

function getScoreColor(score: number): string {
  if (score <= 30) return "text-red-400";
  if (score <= 50) return "text-orange-400";
  if (score <= 70) return "text-yellow-400";
  if (score <= 85) return "text-green-400";
  return "text-emerald-400";
}

function getDeltaColor(delta: number): string {
  if (delta > 0) return "text-emerald-400";
  if (delta < 0) return "text-red-400";
  return "text-[var(--muted-foreground)]";
}

function getDeltaBg(delta: number): string {
  if (delta > 0) return "bg-emerald-500/10";
  if (delta < 0) return "bg-red-500/10";
  return "bg-[var(--secondary)]";
}

/* ------------------------------------------------------------------ */
/*  Dimension Comparison Row                                           */
/* ------------------------------------------------------------------ */

function DimensionRow({
  dimKey,
  original,
  improved,
}: {
  dimKey: DimensionKey;
  original: number;
  improved: number;
}) {
  const delta = improved - original;
  const explanation =
    delta >= 0
      ? DIMENSION_EXPLANATIONS[dimKey].up
      : DIMENSION_EXPLANATIONS[dimKey].down;

  return (
    <div className="flex flex-col gap-1.5 py-3 border-b border-[var(--border)]/30 last:border-0">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-[var(--foreground)] min-w-[130px]">
          {DIMENSION_LABELS[dimKey]}
        </span>
        <div className="flex items-center gap-2 text-sm">
          <span className={getScoreColor(original)}>{original}</span>
          <ArrowRight className="h-3 w-3 text-[var(--muted-foreground)]" />
          <span className={getScoreColor(improved)}>{improved}</span>
          <span
            className={`text-xs font-bold px-2 py-0.5 rounded-full ${getDeltaBg(delta)} ${getDeltaColor(delta)}`}
          >
            {delta > 0 ? "+" : ""}
            {delta}
          </span>
        </div>
      </div>
      {/* Score bars */}
      <div className="flex gap-2 items-center">
        <div className="flex-1 h-1.5 rounded-full bg-[var(--secondary)]/60 overflow-hidden">
          <div
            className="h-full rounded-full bg-[var(--muted-foreground)]/40 transition-all duration-500"
            style={{ width: `${original}%` }}
          />
        </div>
        <div className="flex-1 h-1.5 rounded-full bg-[var(--secondary)]/60 overflow-hidden">
          <div
            className="h-full rounded-full bg-[var(--primary)] transition-all duration-500"
            style={{ width: `${improved}%` }}
          />
        </div>
      </div>
      {delta !== 0 && (
        <p className="text-xs text-[var(--muted-foreground)] italic">
          {explanation}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  History Card                                                       */
/* ------------------------------------------------------------------ */

function HistoryCard({
  item,
  onDelete,
}: {
  item: Improvement;
  onDelete: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const delta = item.improved_score - item.original_score;
  const date = new Date(item.created_at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between p-4 text-left cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <ScoreBadge score={item.original_score} size="sm" />
          <ArrowRight className="h-3 w-3 text-[var(--muted-foreground)] flex-shrink-0" />
          <ScoreBadge score={item.improved_score} size="sm" />
          <span
            className={`text-xs font-bold ${getDeltaColor(delta)}`}
          >
            {delta > 0 ? "+" : ""}
            {delta}
          </span>
          <span className="text-xs text-[var(--muted-foreground)] truncate">
            {item.original_text.slice(0, 60)}
            {item.original_text.length > 60 ? "..." : ""}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="text-[10px] text-[var(--muted-foreground)]">{date}</span>
          <ChevronDown
            className={`h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
          />
        </div>
      </button>
      {expanded && (
        <div className="px-4 pb-4 space-y-3 border-t border-[var(--border)]/30 pt-3">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] mb-1">
              Original
            </p>
            <p className="text-xs text-[var(--foreground)] whitespace-pre-wrap bg-[var(--secondary)]/30 rounded-lg p-3 max-h-32 overflow-y-auto">
              {item.original_text}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[var(--primary)] mb-1">
              Improved
            </p>
            <p className="text-xs text-[var(--foreground)] whitespace-pre-wrap bg-[var(--primary)]/5 rounded-lg p-3 ring-1 ring-[var(--primary)]/20 max-h-32 overflow-y-auto">
              {item.improved_text}
            </p>
          </div>
          <div className="flex justify-end">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete(item.id);
              }}
              className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 transition-colors"
            >
              <Trash2 className="h-3 w-3" />
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Page                                                          */
/* ------------------------------------------------------------------ */

export default function ImprovePage() {
  const { user } = useAuth();
  const { tier, loading: tierLoading } = useSubscriptionTier();
  const isPro = !tierLoading && hasAccess(tier, "ai_rewrite");

  // State
  const [prompt, setPrompt] = useState("");
  const [localScore, setLocalScore] = useState<PromptScore | null>(null);
  const [rewrittenPrompt, setRewrittenPrompt] = useState<string | null>(null);
  const [improvedScore, setImprovedScore] = useState<PromptScore | null>(null);
  const [aiImprovedDimensions, setAiImprovedDimensions] = useState<Record<string, number> | null>(null);
  const [scoring, setScoring] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Improvement[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [upgrading, setUpgrading] = useState(false);

  // Free AI uses
  const [freeUsesRemaining, setFreeUsesRemaining] = useState<number | null>(null);
  const [freeUsesTotal, setFreeUsesTotal] = useState(5);
  const [freeUsesResetsAt, setFreeUsesResetsAt] = useState<string | null>(null);
  const canUseAI = isPro || (freeUsesRemaining !== null && freeUsesRemaining > 0);

  // Fetch free AI usage for free users
  useEffect(() => {
    if (tierLoading || isPro || !user) return;
    const supabase = createBrowserClient();
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return;
      fetch("/api/ai/usage", {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.remaining != null) {
            setFreeUsesRemaining(data.remaining);
            setFreeUsesTotal(data.total);
            setFreeUsesResetsAt(data.resetsAt);
          }
        })
        .catch(() => {});
    });
  }, [user, tierLoading, isPro]);

  // Fetch history on mount
  useEffect(() => {
    if (!user) return;
    const supabase = createBrowserClient();
    (supabase.from("prompt_improvements") as ReturnType<typeof supabase.from>)
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then(({ data, error: err }: { data: any; error: any }) => {
        if (!err && data) {
          setHistory(data as unknown as Improvement[]);
        }
        setHistoryLoading(false);
      });
  }, [user]);

  // Score locally
  const handleScore = useCallback(() => {
    if (!prompt.trim() || prompt.length < 5) {
      setError("Prompt must be at least 5 characters.");
      return;
    }
    setError(null);
    setScoring(true);
    // Reset previous results
    setRewrittenPrompt(null);
    setImprovedScore(null);
    setAiImprovedDimensions(null);
    setSaved(false);

    // Small delay for UX feedback
    setTimeout(() => {
      try {
        const result = scorePrompt(prompt);
        setLocalScore(result);
      } catch {
        setError("Failed to score prompt. Please try again.");
      } finally {
        setScoring(false);
      }
    }, 200);
  }, [prompt]);

  // AI Rewrite
  const handleRewrite = useCallback(async () => {
    if (!localScore || !prompt.trim()) return;
    setError(null);
    setRewriting(true);
    setSaved(false);

    try {
      const supabase = createBrowserClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const res = await fetch("/api/ai/rewrite", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ prompt }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        if (res.status === 429) {
          setError("Rate limited. Please wait a moment and try again.");
        } else {
          setError(body.error || body.message || "AI rewrite failed. Please try again.");
        }
        return;
      }

      const data = await res.json();
      const rewritten = data.rewritten as string;
      setRewrittenPrompt(rewritten);

      // Score the rewritten prompt locally for side-by-side comparison
      const rewrittenLocalScore = scorePrompt(rewritten);
      setImprovedScore(rewrittenLocalScore);

      // If AI also returned dimension scores, store them
      if (data.aiScore) {
        const aiScore = data.aiScore as AiScoreResponse;
        setAiImprovedDimensions({
          specificity: aiScore.specificity,
          contextEngineering: aiScore.contextEngineering,
          taskDecomposition: aiScore.taskDecomposition,
          iterationQuality: aiScore.iterationQuality,
          tokenEfficiency: aiScore.tokenEfficiency,
          outputSpecification: aiScore.outputSpecification,
        });
      }
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setRewriting(false);
    }
  }, [localScore, prompt]);

  // Copy improved prompt
  const handleCopy = useCallback(() => {
    if (!rewrittenPrompt) return;
    navigator.clipboard.writeText(rewrittenPrompt).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [rewrittenPrompt]);

  // Save to history
  const handleSave = useCallback(async () => {
    if (!user || !localScore || !rewrittenPrompt || !improvedScore) return;
    setSaving(true);
    setError(null);

    try {
      const supabase = createBrowserClient();
      const originalDims = dimensionsToRecord(localScore);
      const improvedDims = aiImprovedDimensions || dimensionsToRecord(improvedScore);

      const record = {
        user_id: user.id,
        original_text: prompt,
        improved_text: rewrittenPrompt,
        original_score: localScore.overall,
        improved_score: improvedScore.overall,
        original_dimensions: originalDims,
        improved_dimensions: improvedDims,
      };

      const { data, error: err } = await (
        supabase.from("prompt_improvements") as ReturnType<typeof supabase.from>
      )
        .insert(record as Record<string, unknown>)
        .select()
        .single();

      if (err) {
        console.error("Save error:", err);
        setError("Failed to save. The table may not exist yet — run the migration.");
      } else if (data) {
        setSaved(true);
        setHistory((prev) => [data as unknown as Improvement, ...prev]);
      }
    } catch {
      setError("Failed to save improvement.");
    } finally {
      setSaving(false);
    }
  }, [user, localScore, rewrittenPrompt, improvedScore, aiImprovedDimensions, prompt]);

  // Delete from history
  const handleDelete = useCallback(
    async (id: string) => {
      if (!user) return;
      const supabase = createBrowserClient();
      await (supabase.from("prompt_improvements") as ReturnType<typeof supabase.from>)
        .delete()
        .eq("id", id)
        .eq("user_id", user.id);
      setHistory((prev) => prev.filter((h) => h.id !== id));
    },
    [user]
  );

  // Handle upgrade
  const handleUpgrade = useCallback(async () => {
    setUpgrading(true);
    try {
      await redirectToCheckout();
    } catch (err) {
      console.error("Checkout error:", err);
    } finally {
      setUpgrading(false);
    }
  }, []);

  // Coaching tips derived from the local score (top 3 weakest dimensions)
  const coachingTips = useMemo((): CoachingTip[] => {
    if (!localScore) return [];
    return getTopCoachingTips(localScore, 3);
  }, [localScore]);

  // Dimension keys for iteration
  const dimKeys = Object.keys(DIMENSION_LABELS) as DimensionKey[];

  // Get the improved dimension values (prefer AI score, fall back to local)
  const getImprovedDim = (key: DimensionKey): number => {
    if (aiImprovedDimensions && aiImprovedDimensions[key] != null) {
      return aiImprovedDimensions[key];
    }
    if (improvedScore) {
      return improvedScore.dimensions[key].score;
    }
    return 0;
  };

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <FadeIn>
        <SectionLabel>Improve</SectionLabel>
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[var(--primary)]/10 flex items-center justify-center">
            <FlaskConical className="h-5 w-5 text-[var(--primary)]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--foreground)]">
              Prompt Improvement Lab
            </h1>
            <p className="text-sm text-[var(--muted-foreground)] mt-0.5">
              Score your prompts and get AI-powered rewrites
            </p>
          </div>
        </div>
      </FadeIn>

      {/* Input section */}
      <FadeIn delay={1} className="glass-card gradient-border-card rounded-xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-[var(--primary)] via-[var(--primary)]/50 to-transparent" />
        <div className="p-6">
          <label
            htmlFor="prompt-input"
            className="block text-sm font-medium text-[var(--foreground)] mb-2"
          >
            Paste your prompt
          </label>
          <textarea
            id="prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Enter a prompt you want to improve..."
            rows={5}
            maxLength={10000}
            className="w-full rounded-lg bg-[var(--secondary)]/40 border border-[var(--border)]/50 px-4 py-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 resize-y transition-all"
          />
          <div className="flex items-center justify-between mt-3">
            <span className="text-[10px] text-[var(--muted-foreground)]">
              {prompt.length.toLocaleString()} / 10,000 characters
            </span>
            <button
              onClick={handleScore}
              disabled={scoring || prompt.length < 5}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {scoring ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Score It
            </button>
          </div>
        </div>
      </FadeIn>

      {/* Error */}
      {error && (
        <FadeIn className="rounded-xl bg-red-500/10 ring-1 ring-red-500/20 px-4 py-3 text-sm text-red-400">
          {error}
        </FadeIn>
      )}

      {/* Results section */}
      {localScore && (
        <FadeIn className="space-y-6">
          {/* Score overview cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Original score */}
            <div className="glass-card gradient-border-card rounded-xl p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] opacity-60">
                    Original Score
                  </p>
                  <p className="text-3xl font-bold text-[var(--foreground)] mt-1">
                    {localScore.overall}
                  </p>
                </div>
                <ScoreBadge score={localScore.overall} size="lg" />
              </div>
              <div className="space-y-2">
                {dimKeys.map((key) => (
                  <div key={key} className="flex items-center gap-2">
                    <span className="text-[10px] text-[var(--muted-foreground)] w-24 truncate">
                      {DIMENSION_LABELS[key]}
                    </span>
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--secondary)]/60 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--muted-foreground)]/40 transition-all duration-700"
                        style={{ width: `${localScore.dimensions[key].score}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium text-[var(--muted-foreground)] w-6 text-right">
                      {localScore.dimensions[key].score}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Improved score (or CTA) */}
            <div className="glass-card gradient-border-card rounded-xl p-6">
              {improvedScore ? (
                <>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--primary)] opacity-80">
                        AI Improved
                      </p>
                      <p className="text-3xl font-bold text-[var(--foreground)] mt-1">
                        {improvedScore.overall}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-bold ${getDeltaColor(
                          improvedScore.overall - localScore.overall
                        )}`}
                      >
                        {improvedScore.overall - localScore.overall > 0 ? "+" : ""}
                        {improvedScore.overall - localScore.overall}
                      </span>
                      <ScoreBadge score={improvedScore.overall} size="lg" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    {dimKeys.map((key) => (
                      <div key={key} className="flex items-center gap-2">
                        <span className="text-[10px] text-[var(--muted-foreground)] w-24 truncate">
                          {DIMENSION_LABELS[key]}
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--secondary)]/60 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--primary)] transition-all duration-700"
                            style={{ width: `${getImprovedDim(key)}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-medium text-[var(--primary)] w-6 text-right">
                          {getImprovedDim(key)}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[200px] text-center">
                  {canUseAI ? (
                    <>
                      <div className="h-12 w-12 rounded-xl bg-[var(--primary)]/10 flex items-center justify-center mb-4">
                        <Sparkles className="h-6 w-6 text-[var(--primary)]" />
                      </div>
                      <p className="text-sm text-[var(--muted-foreground)] mb-2">
                        Get an AI-powered rewrite of your prompt
                      </p>
                      {!isPro && freeUsesRemaining !== null && (
                        <p className="text-xs text-[var(--primary)] font-medium mb-3">
                          {freeUsesRemaining} of {freeUsesTotal} free AI enhances remaining today
                        </p>
                      )}
                      <button
                        onClick={() => {
                          handleRewrite();
                          // Optimistically decrement free uses
                          if (!isPro && freeUsesRemaining !== null) {
                            setFreeUsesRemaining(Math.max(0, freeUsesRemaining - 1));
                          }
                        }}
                        disabled={rewriting}
                        className="flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-sm font-semibold hover:brightness-110 transition-all disabled:opacity-60"
                      >
                        {rewriting ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Improving...
                          </>
                        ) : (
                          <>
                            <Zap className="h-4 w-4" />
                            AI Improve
                          </>
                        )}
                      </button>
                    </>
                  ) : freeUsesRemaining === 0 ? (
                    <>
                      <div className="h-12 w-12 rounded-xl bg-amber-500/10 flex items-center justify-center mb-4">
                        <Lock className="h-6 w-6 text-amber-400" />
                      </div>
                      <p className="text-sm font-medium text-[var(--foreground)] mb-1">
                        Free AI enhances used up today
                      </p>
                      <p className="text-xs text-[var(--muted-foreground)] mb-1">
                        {freeUsesResetsAt ? `Resets ${new Date(freeUsesResetsAt).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}` : "Resets weekly"}
                      </p>
                      <p className="text-xs text-[var(--muted-foreground)] mb-4">
                        Upgrade for unlimited AI-powered rewrites
                      </p>
                      <button
                        onClick={handleUpgrade}
                        disabled={upgrading}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-sm font-semibold hover:brightness-110 transition-all disabled:opacity-60"
                      >
                        {upgrading ? (
                          "Redirecting..."
                        ) : (
                          <>
                            <Zap className="h-4 w-4" />
                            Upgrade to Pro — $9/mo
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="h-12 w-12 rounded-xl bg-amber-500/10 flex items-center justify-center mb-4">
                        <Lock className="h-6 w-6 text-amber-400" />
                      </div>
                      <p className="text-sm font-medium text-[var(--foreground)] mb-1">
                        AI Improve is a Pro feature
                      </p>
                      <p className="text-xs text-[var(--muted-foreground)] mb-4">
                        Upgrade to get AI-powered prompt rewrites
                      </p>
                      <button
                        onClick={handleUpgrade}
                        disabled={upgrading}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-sm font-semibold hover:brightness-110 transition-all disabled:opacity-60"
                      >
                        {upgrading ? (
                          "Redirecting..."
                        ) : (
                          <>
                            <Zap className="h-4 w-4" />
                            Upgrade to Pro — $9/mo
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Coaching tips panel */}
          {coachingTips.length > 0 && (
            <div className="glass-card rounded-xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <Lightbulb className="h-4 w-4 text-[var(--primary)]" />
                <h3 className="text-sm font-semibold text-[var(--foreground)]">
                  Coaching Tips
                </h3>
                <span className="text-[10px] text-[var(--muted-foreground)] ml-auto">
                  Based on your weakest dimensions
                </span>
              </div>
              <div className="space-y-3">
                {coachingTips.map((tip, i) => (
                  <div key={i} className="flex gap-3">
                    <div className="flex-shrink-0 w-5 h-5 rounded-full bg-[var(--primary)]/10 flex items-center justify-center mt-0.5">
                      <span className="text-[10px] font-bold text-[var(--primary)]">{i + 1}</span>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-[var(--foreground)] mb-0.5">
                        {tip.dimension}
                      </p>
                      <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                        {tip.tip}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Dimension-by-dimension comparison */}
          {improvedScore && (
            <FadeIn className="glass-card gradient-border-card rounded-xl overflow-hidden">
              <div className="h-1 bg-gradient-to-r from-emerald-500 via-emerald-500/50 to-transparent" />
              <div className="p-6">
                <div className="flex items-center gap-2 mb-4">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <SectionLabel>Dimension Breakdown</SectionLabel>
                </div>
                <div className="flex items-center gap-4 mb-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">
                  <div className="flex items-center gap-1.5">
                    <div className="h-2 w-6 rounded-full bg-[var(--muted-foreground)]/40" />
                    Original
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="h-2 w-6 rounded-full bg-[var(--primary)]" />
                    Improved
                  </div>
                </div>
                {dimKeys.map((key) => (
                  <DimensionRow
                    key={key}
                    dimKey={key}
                    original={localScore.dimensions[key].score}
                    improved={getImprovedDim(key)}
                  />
                ))}
              </div>
            </FadeIn>
          )}

          {/* Rewritten prompt */}
          {rewrittenPrompt && (
            <FadeIn className="glass-card gradient-border-card rounded-xl overflow-hidden">
              <div className="h-1 bg-gradient-to-r from-[var(--primary)] via-[var(--primary)]/50 to-transparent" />
              <div className="p-6">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
                    <SectionLabel>AI-Rewritten Prompt</SectionLabel>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleCopy}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--secondary)]/60 text-[var(--foreground)] hover:bg-[var(--secondary)] transition-colors"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy
                        </>
                      )}
                    </button>
                    <button
                      onClick={handleSave}
                      disabled={saving || saved}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20 transition-colors disabled:opacity-50"
                    >
                      {saved ? (
                        <>
                          <Check className="h-3 w-3" />
                          Saved
                        </>
                      ) : saving ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <History className="h-3 w-3" />
                          Save
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--secondary)]/30 p-4 text-sm text-[var(--foreground)] whitespace-pre-wrap leading-relaxed ring-1 ring-[var(--primary)]/10 max-h-80 overflow-y-auto">
                  {rewrittenPrompt}
                </div>
              </div>
            </FadeIn>
          )}
        </FadeIn>
      )}

      {/* History section */}
      <FadeIn delay={2}>
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          <SectionLabel>Improvement History</SectionLabel>
        </div>

        {historyLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass-card rounded-xl p-4 animate-pulse"
              >
                <div className="flex items-center gap-3">
                  <div className="h-6 w-10 rounded-full bg-[var(--secondary)]" />
                  <div className="h-3 w-3 rounded bg-[var(--secondary)]" />
                  <div className="h-6 w-10 rounded-full bg-[var(--secondary)]" />
                  <div className="flex-1 h-3 rounded bg-[var(--secondary)]" />
                </div>
              </div>
            ))}
          </div>
        ) : history.length === 0 ? (
          <div className="glass-card gradient-border-card rounded-xl p-8 text-center">
            <div className="h-12 w-12 rounded-xl bg-[var(--secondary)]/60 flex items-center justify-center mx-auto mb-3">
              <History className="h-6 w-6 text-[var(--muted-foreground)]" />
            </div>
            <p className="text-sm text-[var(--muted-foreground)]">
              No improvements saved yet. Score a prompt and click &ldquo;Save&rdquo; to build your history.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {history.map((item) => (
              <HistoryCard key={item.id} item={item} onDelete={handleDelete} />
            ))}
          </div>
        )}
      </FadeIn>
    </div>
  );
}
