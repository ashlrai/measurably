"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  BookOpen,
  Copy,
  GitFork,
  Star,
  Filter,
  Plus,
  ChevronDown,
  ChevronUp,
  Check,
  TrendingUp,
  Zap,
  Target,
  BarChart3,
  Flame,
  FileText,
  Search,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Skeleton } from "@/components/ui/skeleton";
import ScoreBadge from "@/components/ui/score-badge";
import { scorePrompt } from "@/lib/scoring/engine";
import { useToast } from "@/hooks/use-toast";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Template = {
  id: string;
  title: string;
  description: string;
  template_text: string;
  category: string;
  dimension_focus: string;
  tags: string[];
  avg_aes: number;
  times_used: number;
  times_forked: number;
  created_at: string;
  user_id: string | null;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CATEGORIES = [
  { key: "all", label: "All" },
  { key: "coding", label: "Coding" },
  { key: "writing", label: "Writing" },
  { key: "research", label: "Research" },
  { key: "analysis", label: "Analysis" },
  { key: "creative", label: "Creative" },
  { key: "business", label: "Business" },
];

const SORT_OPTIONS = [
  { key: "popular", label: "Most Used" },
  { key: "highest_score", label: "Highest Score" },
  { key: "newest", label: "Newest" },
];

const DIMENSION_LABELS: Record<string, { label: string; icon: React.ElementType }> = {
  specificity: { label: "Specificity", icon: Target },
  contextEngineering: { label: "Context", icon: Zap },
  taskDecomposition: { label: "Decomposition", icon: BarChart3 },
  iterationQuality: { label: "Iteration", icon: TrendingUp },
  tokenEfficiency: { label: "Efficiency", icon: Flame },
  outputSpecification: { label: "Output Spec", icon: FileText },
};

const DIMENSION_OPTIONS = [
  { key: "", label: "All Dimensions" },
  { key: "specificity", label: "Specificity" },
  { key: "contextEngineering", label: "Context Engineering" },
  { key: "taskDecomposition", label: "Task Decomposition" },
  { key: "iterationQuality", label: "Iteration Quality" },
  { key: "tokenEfficiency", label: "Token Efficiency" },
  { key: "outputSpecification", label: "Output Specification" },
];

const CATEGORY_COLORS: Record<string, { bg: string; text: string }> = {
  coding: { bg: "bg-blue-500/15", text: "text-blue-400" },
  writing: { bg: "bg-purple-500/15", text: "text-purple-400" },
  research: { bg: "bg-cyan-500/15", text: "text-cyan-400" },
  analysis: { bg: "bg-amber-500/15", text: "text-amber-400" },
  creative: { bg: "bg-pink-500/15", text: "text-pink-400" },
  business: { bg: "bg-emerald-500/15", text: "text-emerald-400" },
};

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

function useTemplates(category: string, dimension: string, sort: string) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchTemplates = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (category && category !== "all") params.set("category", category);
      if (dimension) params.set("dimension", dimension);
      params.set("sort", sort);
      params.set("limit", "50");

      const res = await fetch(`/api/templates?${params.toString()}`);
      if (!res.ok) {
        throw new Error("Failed to fetch templates");
      }
      const data = await res.json();
      setTemplates(data.templates ?? []);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setIsLoading(false);
    }
  }, [category, dimension, sort]);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  return { templates, total, isLoading, error, refetch: fetchTemplates };
}

// ---------------------------------------------------------------------------
// Category Tab Bar
// ---------------------------------------------------------------------------

function CategoryTabs({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--secondary)] overflow-x-auto">
      {CATEGORIES.map((cat) => (
        <button
          key={cat.key}
          onClick={() => onChange(cat.key)}
          className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all duration-200 whitespace-nowrap ${
            value === cat.key
              ? "bg-[var(--primary)] text-white shadow-sm"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          }`}
        >
          {cat.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sort & Filter Bar
// ---------------------------------------------------------------------------

function SortFilterBar({
  sort,
  onSortChange,
  dimension,
  onDimensionChange,
}: {
  sort: string;
  onSortChange: (v: string) => void;
  dimension: string;
  onDimensionChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* Sort */}
      <div className="flex items-center gap-2">
        <Filter className="h-4 w-4 text-[var(--muted-foreground)]" />
        <select
          value={sort}
          onChange={(e) => onSortChange(e.target.value)}
          className="text-sm bg-[var(--secondary)] text-[var(--foreground)] border border-[var(--border)] rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
        >
          {SORT_OPTIONS.map((opt) => (
            <option key={opt.key} value={opt.key}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Dimension filter */}
      <select
        value={dimension}
        onChange={(e) => onDimensionChange(e.target.value)}
        className="text-sm bg-[var(--secondary)] text-[var(--foreground)] border border-[var(--border)] rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
      >
        {DIMENSION_OPTIONS.map((opt) => (
          <option key={opt.key} value={opt.key}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Template Card
// ---------------------------------------------------------------------------

function TemplateCard({
  template,
  onUse,
  onFork,
}: {
  template: Template;
  onUse: () => void;
  onFork: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);

  const catColor = CATEGORY_COLORS[template.category] ?? {
    bg: "bg-gray-500/15",
    text: "text-gray-400",
  };

  const dimInfo = DIMENSION_LABELS[template.dimension_focus];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(template.template_text);
      setCopied(true);
      onUse();
      toast({ title: "Template copied!", type: "success" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback for older browsers
      const textArea = document.createElement("textarea");
      textArea.value = template.template_text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
      setCopied(true);
      onUse();
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="glass-card rounded-2xl p-5 flex flex-col gap-4 animate-fade-in transition-all duration-300 hover:scale-[1.01] hover:shadow-lg">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-[var(--foreground)] line-clamp-2 leading-snug">
            {template.title}
          </h3>
          <p className="text-xs text-[var(--muted-foreground)] mt-1 line-clamp-2">
            {template.description}
          </p>
        </div>
        <ScoreBadge score={template.avg_aes} size="sm" />
      </div>

      {/* Badges */}
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${catColor.bg} ${catColor.text}`}
        >
          {template.category}
        </span>
        {dimInfo && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--primary)]/10 text-[var(--primary)]">
            <dimInfo.icon className="h-2.5 w-2.5" />
            {dimInfo.label}
          </span>
        )}
      </div>

      {/* Expandable template text */}
      <div>
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1 text-[10px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3 w-3" />
              Hide template
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" />
              Preview template
            </>
          )}
        </button>
        {expanded && (
          <div className="mt-2 p-3 rounded-lg bg-[var(--secondary)] border border-[var(--border)] max-h-48 overflow-y-auto">
            <p className="text-xs text-[var(--foreground)] whitespace-pre-wrap leading-relaxed">
              {template.template_text}
            </p>
          </div>
        )}
      </div>

      {/* Tags */}
      {template.tags && template.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {template.tags.slice(0, 4).map((tag) => (
            <span
              key={tag}
              className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-[var(--secondary)] text-[var(--muted-foreground)]"
            >
              #{tag}
            </span>
          ))}
          {template.tags.length > 4 && (
            <span className="text-[9px] text-[var(--muted-foreground)]">
              +{template.tags.length - 4}
            </span>
          )}
        </div>
      )}

      {/* Stats + Actions */}
      <div className="flex items-center justify-between mt-auto pt-2 border-t border-[var(--border)]">
        <div className="flex items-center gap-4 text-xs text-[var(--muted-foreground)]">
          <span className="flex items-center gap-1">
            <Copy className="h-3 w-3" />
            {template.times_used}
          </span>
          <span className="flex items-center gap-1">
            <GitFork className="h-3 w-3" />
            {template.times_forked}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleCopy}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 ${
              copied
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20 hover:scale-105"
            }`}
          >
            {copied ? (
              <>
                <Check className="h-3 w-3" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Use
              </>
            )}
          </button>
          <button
            onClick={onFork}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--secondary)]/80 hover:scale-105 transition-all duration-200"
          >
            <GitFork className="h-3 w-3" />
            Fork
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Submit Template Form
// ---------------------------------------------------------------------------

function SubmitTemplateForm({ onSuccess }: { onSuccess: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [templateText, setTemplateText] = useState("");
  const [category, setCategory] = useState("coding");
  const [dimensionFocus, setDimensionFocus] = useState("specificity");
  const [tagsInput, setTagsInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const { toast } = useToast();

  // Live AES preview
  const liveScore = useMemo(() => {
    if (!templateText || templateText.length < 50) return null;
    try {
      return scorePrompt(templateText);
    } catch {
      return null;
    }
  }, [templateText]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(false);

    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 10);

      const res = await fetch("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          template_text: templateText.trim(),
          category,
          dimension_focus: dimensionFocus,
          tags,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to submit template");
      }

      setSubmitSuccess(true);
      setTitle("");
      setDescription("");
      setTemplateText("");
      setTagsInput("");
      onSuccess();
      toast({ title: "Template submitted!", type: "success" });

      setTimeout(() => {
        setSubmitSuccess(false);
        setIsOpen(false);
      }, 2000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to submit";
      setSubmitError(msg);
      toast({ title: "Submission failed", description: msg, type: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="glass-card rounded-2xl overflow-hidden animate-fade-in">
      {/* Toggle header */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between p-5 hover:bg-[var(--secondary)]/30 transition-colors"
      >
        <div className="flex items-center gap-3">
          <div
            className="h-10 w-10 rounded-xl flex items-center justify-center"
            style={{
              background:
                "linear-gradient(135deg, rgba(13,148,136,0.15), rgba(6,182,212,0.1))",
              border: "1px solid rgba(13,148,136,0.2)",
            }}
          >
            <Plus className="h-5 w-5 text-[var(--primary)]" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold text-[var(--foreground)]">
              Share a Template
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              Contribute a high-scoring prompt to the community
            </p>
          </div>
        </div>
        <ChevronDown
          className={`h-5 w-5 text-[var(--muted-foreground)] transition-transform duration-200 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {/* Form body */}
      {isOpen && (
        <form onSubmit={handleSubmit} className="px-5 pb-5 space-y-4">
          <div className="border-t border-[var(--border)] pt-4" />

          {/* Title */}
          <div>
            <label className="block text-xs font-semibold text-[var(--foreground)] mb-1.5">
              Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Detailed Code Review Request"
              className="w-full px-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
              maxLength={120}
              required
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-semibold text-[var(--foreground)] mb-1.5">
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description of what this template does"
              className="w-full px-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
              maxLength={500}
              required
            />
          </div>

          {/* Row: Category + Dimension */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--foreground)] mb-1.5">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
              >
                {CATEGORIES.filter((c) => c.key !== "all").map((cat) => (
                  <option key={cat.key} value={cat.key}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--foreground)] mb-1.5">
                Dimension Focus
              </label>
              <select
                value={dimensionFocus}
                onChange={(e) => setDimensionFocus(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
              >
                {DIMENSION_OPTIONS.filter((d) => d.key !== "").map((dim) => (
                  <option key={dim.key} value={dim.key}>
                    {dim.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Tags */}
          <div>
            <label className="block text-xs font-semibold text-[var(--foreground)] mb-1.5">
              Tags{" "}
              <span className="font-normal text-[var(--muted-foreground)]">
                (comma-separated, max 10)
              </span>
            </label>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g., code-review, typescript, refactoring"
              className="w-full px-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
            />
          </div>

          {/* Template text */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-[var(--foreground)]">
                Template Text
              </label>
              {liveScore && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-[var(--muted-foreground)]">
                    Live AES:
                  </span>
                  <ScoreBadge score={liveScore.overall} size="sm" />
                </div>
              )}
            </div>
            <textarea
              value={templateText}
              onChange={(e) => setTemplateText(e.target.value)}
              placeholder="Paste or write your prompt template here (min 50 characters)..."
              className="w-full h-40 px-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 resize-y"
              maxLength={10000}
              required
            />
            <div className="flex items-center justify-between mt-1">
              <span className="text-[10px] text-[var(--muted-foreground)]">
                {templateText.length}/10,000 characters
              </span>
              {liveScore && (
                <div className="flex items-center gap-3 text-[10px] text-[var(--muted-foreground)]">
                  {Object.entries(liveScore.dimensions).map(([key, dim]) => {
                    const info = DIMENSION_LABELS[key];
                    if (!info) return null;
                    return (
                      <span key={key} className="flex items-center gap-0.5">
                        <info.icon className="h-2.5 w-2.5" />
                        {dim.score}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Error / Success */}
          {submitError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-sm text-red-400">
              {submitError}
            </div>
          )}
          {submitSuccess && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-400 flex items-center gap-2">
              <Check className="h-4 w-4" />
              Template submitted successfully!
            </div>
          )}

          {/* Submit button */}
          <button
            type="submit"
            disabled={
              isSubmitting ||
              !title.trim() ||
              !description.trim() ||
              templateText.trim().length < 50
            }
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 hover:scale-[1.02] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
            style={{
              background: "linear-gradient(135deg, #0d9488, #06b6d4)",
              boxShadow: "0 0 20px rgba(13,148,136,0.3)",
            }}
          >
            {isSubmitting ? (
              <>
                <div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Submitting...
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" />
                Submit Template
              </>
            )}
          </button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Empty State
// ---------------------------------------------------------------------------

function EmptyState() {
  return (
    <div className="glass-card rounded-2xl p-12 text-center animate-fade-in">
      <Search className="h-10 w-10 text-[var(--muted-foreground)] mx-auto mb-4" />
      <h3 className="text-lg font-semibold text-[var(--foreground)] mb-2">
        No templates found
      </h3>
      <p className="text-sm text-[var(--muted-foreground)] max-w-md mx-auto">
        Try a different category or filter. You can also be the first to share a
        template in this category!
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading Skeleton
// ---------------------------------------------------------------------------

function TemplatesSkeleton() {
  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-20 lg:pb-0">
      <div>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 mt-2" />
      </div>
      <Skeleton className="h-10 w-full max-w-lg" />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-56 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function TemplatesPage() {
  const { user } = useAuth();
  const [category, setCategory] = useState("all");
  const [dimension, setDimension] = useState("");
  const [sort, setSort] = useState("popular");

  const { templates, total, isLoading, error, refetch } = useTemplates(
    category,
    dimension,
    sort
  );

  // Fork handler — navigate to improve lab (or copy with fork tracking)
  const handleFork = async (template: Template) => {
    try {
      // Track the fork
      await fetch(`/api/templates/${template.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "fork" }),
      });

      // Copy to clipboard and let user modify it
      await navigator.clipboard.writeText(template.template_text);

      // If improve lab exists, navigate there; otherwise just copy
      // For now, copy with a visual indication
    } catch {
      // Silent fail on tracking, still works for the user
    }
  };

  // Use handler — track usage
  const handleUse = async (template: Template) => {
    try {
      await fetch(`/api/templates/${template.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "use" }),
      });
    } catch {
      // Silent fail on tracking
    }
  };

  if (isLoading) return <TemplatesSkeleton />;

  return (
    <div className="max-w-6xl mx-auto space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="animate-fade-in">
        <div className="flex items-center gap-3 mb-1">
          <div className="relative">
            <BookOpen
              className="h-7 w-7 text-[var(--primary)]"
              style={{
                filter: "drop-shadow(0 0 8px rgba(13,148,136,0.4))",
              }}
            />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--foreground)]">
              Prompt Templates
            </h1>
            <p className="text-sm text-[var(--muted-foreground)]">
              Community-curated prompts that score high
            </p>
          </div>
        </div>
      </div>

      {/* Category tabs */}
      <div className="animate-fade-in delay-100">
        <CategoryTabs value={category} onChange={setCategory} />
      </div>

      {/* Sort + filter bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-fade-in delay-200">
        <SortFilterBar
          sort={sort}
          onSortChange={setSort}
          dimension={dimension}
          onDimensionChange={setDimension}
        />
        <p className="text-xs text-[var(--muted-foreground)]">
          {total} template{total !== 1 ? "s" : ""} found
        </p>
      </div>

      {/* Error state */}
      {error && (
        <div className="glass-card rounded-2xl p-5 border border-red-500/20 animate-fade-in">
          <p className="text-sm text-red-400">{error}</p>
          <button
            onClick={refetch}
            className="mt-2 text-xs font-semibold text-[var(--primary)] hover:underline"
          >
            Retry
          </button>
        </div>
      )}

      {/* Template grid */}
      {!error && templates.length === 0 ? (
        <EmptyState />
      ) : !error ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 animate-fade-in delay-300">
          {templates.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              onUse={() => handleUse(template)}
              onFork={() => handleFork(template)}
            />
          ))}
        </div>
      ) : null}

      {/* Submit form (authenticated users only) */}
      {user ? (
        <SubmitTemplateForm onSuccess={refetch} />
      ) : (
        <div className="glass-card rounded-2xl p-6 text-center animate-fade-in delay-400">
          <Star
            className="h-8 w-8 text-amber-400 mx-auto mb-3"
            style={{
              filter: "drop-shadow(0 0 6px rgba(245,158,11,0.4))",
            }}
          />
          <h3 className="text-sm font-semibold text-[var(--foreground)] mb-1">
            Want to share a template?
          </h3>
          <p className="text-xs text-[var(--muted-foreground)] mb-3">
            Sign in to contribute your best prompts to the community.
          </p>
          <a
            href="/auth/login"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white transition-all duration-200 hover:brightness-110"
            style={{
              background: "linear-gradient(135deg, #0d9488, #06b6d4)",
            }}
          >
            Sign In
          </a>
        </div>
      )}

      {/* Stats footer */}
      <div className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-6 text-xs text-[var(--muted-foreground)] animate-fade-in delay-500">
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Templates:{" "}
          <strong className="text-[var(--foreground)]">{total}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Avg AES:{" "}
          <strong className="text-[var(--foreground)]">
            {templates.length > 0
              ? Math.round(
                  templates.reduce((s, t) => s + t.avg_aes, 0) /
                    templates.length
                )
              : 0}
          </strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Total uses:{" "}
          <strong className="text-[var(--foreground)]">
            {templates.reduce((s, t) => s + t.times_used, 0)}
          </strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Total forks:{" "}
          <strong className="text-[var(--foreground)]">
            {templates.reduce((s, t) => s + t.times_forked, 0)}
          </strong>
        </span>
      </div>
    </div>
  );
}
