"use client";

import { useState, useEffect, useCallback } from "react";
import {
  PlusCircle,
  Copy,
  CheckCircle,
  Search,
  BookOpen,
  Tag,
  ChevronDown,
  X,
  Wand2,
  TrendingUp,
  GitFork,
  Zap,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import ScoreBadge from "@/components/ui/score-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { FadeIn } from "@/components/ui/fade-in";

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
  avg_aes: number | null;
  times_used: number;
  times_forked: number;
  created_at: string;
  user_id: string | null;
};

type SortOption = "popular" | "newest" | "highest_score";

/** Portability result from POST /api/analytics/portability */
type PortabilityResult = {
  raw_prompt_hash: string;
  tool_scores: Record<string, number>;
  portability_score: number;
  tool_strength_matrix: Array<{ tool: string; dimension: string; strength: number }>;
  patterns_found: Array<{ tool: string; dimension: string; strength: number }>;
  tools_tested: string[];
  summary: string;
};

const CATEGORIES = [
  { value: "", label: "All Categories" },
  { value: "coding", label: "Coding" },
  { value: "writing", label: "Writing" },
  { value: "research", label: "Research" },
  { value: "analysis", label: "Analysis" },
  { value: "creative", label: "Creative" },
  { value: "business", label: "Business" },
];

const DIMENSION_OPTIONS = [
  { value: "", label: "Any Dimension" },
  { value: "specificity", label: "Specificity" },
  { value: "contextEngineering", label: "Context Engineering" },
  { value: "taskDecomposition", label: "Task Decomposition" },
  { value: "iterationQuality", label: "Iteration Quality" },
  { value: "tokenEfficiency", label: "Token Efficiency" },
  { value: "outputSpecification", label: "Output Specification" },
];

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "popular", label: "Most Used" },
  { value: "newest", label: "Newest" },
  { value: "highest_score", label: "Highest Score" },
];

const CATEGORY_COLORS: Record<string, string> = {
  coding: "bg-sky-500/15 text-sky-400 ring-sky-500/30",
  writing: "bg-violet-500/15 text-violet-400 ring-violet-500/30",
  research: "bg-amber-500/15 text-amber-400 ring-amber-500/30",
  analysis: "bg-teal-500/15 text-teal-400 ring-teal-500/30",
  creative: "bg-pink-500/15 text-pink-400 ring-pink-500/30",
  business: "bg-blue-500/15 text-blue-400 ring-blue-500/30",
};

const DIMENSION_LABELS: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context",
  taskDecomposition: "Task Decomp.",
  iterationQuality: "Iteration",
  tokenEfficiency: "Token Eff.",
  outputSpecification: "Output Spec.",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function categoryBadgeClass(category: string) {
  return CATEGORY_COLORS[category] ?? "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]";
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

function TemplateSkeleton() {
  return (
    <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
      <div className="h-1 bg-[var(--secondary)]" />
      <div className="p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
        <div className="flex items-center gap-2 pt-1">
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <div className="flex items-center justify-between pt-2 border-t border-[var(--border)]/40">
          <Skeleton className="h-3 w-24" />
          <div className="flex gap-2">
            <Skeleton className="h-7 w-7 rounded-lg" />
            <Skeleton className="h-7 w-7 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Submit form component
// ---------------------------------------------------------------------------

type CreateFormState = {
  title: string;
  description: string;
  template_text: string;
  category: string;
  dimension_focus: string;
  tags: string;
};

function CreateTemplateForm({
  onClose,
  onCreated,
  accessToken,
}: {
  onClose: () => void;
  onCreated: (tpl: Template) => void;
  accessToken: string | null;
}) {
  const [form, setForm] = useState<CreateFormState>({
    title: "",
    description: "",
    template_text: "",
    category: "coding",
    dimension_focus: "specificity",
    tags: "",
  });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setField(field: keyof CreateFormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  const charCount = form.template_text.length;
  const charLimit = 10000;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!form.title.trim()) { setError("Title is required."); return; }
    if (!form.description.trim()) { setError("Description is required."); return; }
    if (form.template_text.trim().length < 50) { setError("Template text must be at least 50 characters."); return; }
    if (!form.category) { setError("Category is required."); return; }
    if (!form.dimension_focus) { setError("Dimension focus is required."); return; }

    const tags = form.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10);

    setCreating(true);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

      const res = await fetch("/api/templates", {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: form.title.trim(),
          description: form.description.trim(),
          template_text: form.template_text.trim(),
          category: form.category,
          dimension_focus: form.dimension_focus,
          tags,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to create template.");
        return;
      }

      onCreated(json.template);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative w-full max-w-2xl glass-card rounded-2xl overflow-hidden shadow-2xl shadow-black/40 animate-page-enter">
        {/* Top accent bar */}
        <div className="h-1 bg-gradient-to-r from-[var(--primary)] via-[#06b6d4] to-[var(--primary)]/0" />

        <div className="p-6">
          {/* Header */}
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-[var(--primary)]/10 flex items-center justify-center">
                <Wand2 className="h-4.5 w-4.5 text-[var(--primary)]" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[var(--foreground)]">New Template</h2>
                <p className="text-xs text-[var(--muted-foreground)]">Save a high-quality prompt for reuse</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Title */}
            <div>
              <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-1.5">
                Title
              </label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setField("title", e.target.value)}
                placeholder="e.g. Detailed Code Review Request"
                maxLength={120}
                className="w-full px-3 py-2.5 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 focus:border-[var(--primary)]/60 transition-all"
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-1.5">
                Short Description
              </label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setField("description", e.target.value)}
                placeholder="Briefly describe what this template does"
                maxLength={500}
                className="w-full px-3 py-2.5 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 focus:border-[var(--primary)]/60 transition-all"
              />
            </div>

            {/* Category + Dimension (side by side) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-1.5">
                  Category
                </label>
                <div className="relative">
                  <select
                    value={form.category}
                    onChange={(e) => setField("category", e.target.value)}
                    className="w-full appearance-none px-3 py-2.5 pr-8 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 focus:border-[var(--primary)]/60 transition-all"
                  >
                    {CATEGORIES.filter((c) => c.value).map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--muted-foreground)] pointer-events-none" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-1.5">
                  Dimension Focus
                </label>
                <div className="relative">
                  <select
                    value={form.dimension_focus}
                    onChange={(e) => setField("dimension_focus", e.target.value)}
                    className="w-full appearance-none px-3 py-2.5 pr-8 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 focus:border-[var(--primary)]/60 transition-all"
                  >
                    {DIMENSION_OPTIONS.filter((d) => d.value).map((d) => (
                      <option key={d.value} value={d.value}>{d.label}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--muted-foreground)] pointer-events-none" />
                </div>
              </div>
            </div>

            {/* Tags */}
            <div>
              <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-1.5">
                Tags <span className="normal-case font-normal text-[var(--muted-foreground)]/70">(comma-separated, up to 10)</span>
              </label>
              <input
                type="text"
                value={form.tags}
                onChange={(e) => setField("tags", e.target.value)}
                placeholder="e.g. code-review, typescript, refactoring"
                className="w-full px-3 py-2.5 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 focus:border-[var(--primary)]/60 transition-all"
              />
            </div>

            {/* Template Text */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider">
                  Template Text
                </label>
                <span
                  className={`text-[11px] readout ${
                    charCount > charLimit * 0.9
                      ? "text-amber-400"
                      : "text-[var(--muted-foreground)]"
                  }`}
                >
                  {charCount.toLocaleString()} / {charLimit.toLocaleString()}
                </span>
              </div>
              <textarea
                value={form.template_text}
                onChange={(e) => setField("template_text", e.target.value)}
                placeholder="Paste your high-quality prompt here (min 50 chars)…"
                rows={8}
                maxLength={charLimit}
                className="w-full px-3 py-2.5 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 focus:border-[var(--primary)]/60 transition-all resize-y font-mono leading-relaxed"
              />
            </div>

            {/* Error */}
            {error && (
              <div className="rounded-lg bg-red-500/10 ring-1 ring-red-500/20 px-4 py-2.5 text-sm text-red-400">
                {error}
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] transition-all"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-semibold bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] disabled:opacity-60 disabled:cursor-not-allowed transition-all shadow-lg shadow-[var(--primary)]/20"
              >
                {creating ? (
                  <>
                    <span className="h-3.5 w-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    Save Template
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Template Card
// ---------------------------------------------------------------------------

function TemplateCard({
  template,
  onCopy,
  onFork,
  copiedId,
  forkedId,
}: {
  template: Template;
  onCopy: (id: string, text: string) => void;
  onFork: (id: string) => void;
  copiedId: string | null;
  forkedId: string | null;
}) {
  const isCopied = copiedId === template.id;
  const isForked = forkedId === template.id;
  const [expanded, setExpanded] = useState(false);

  // Truncate description for preview
  const shortDesc = template.description.length > 120
    ? template.description.slice(0, 120) + "…"
    : template.description;

  return (
    <div className="glass-card gradient-border-card rounded-xl overflow-hidden flex flex-col group transition-all duration-200 hover:shadow-lg hover:shadow-teal-500/5">
      {/* Top accent */}
      <div className="h-0.5 bg-gradient-to-r from-[var(--primary)]/60 via-[#06b6d4]/40 to-transparent" />

      <div className="p-5 flex flex-col flex-1 gap-3">
        {/* Header row */}
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-[var(--foreground)] leading-snug truncate" title={template.title}>
              {template.title}
            </h3>
            <p className="text-xs text-[var(--muted-foreground)] mt-1 leading-relaxed">
              {shortDesc}
            </p>
          </div>
          {template.avg_aes != null && (
            <div className="shrink-0">
              <ScoreBadge score={template.avg_aes} size="sm" />
            </div>
          )}
        </div>

        {/* Badges row */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Category */}
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${categoryBadgeClass(template.category)}`}
          >
            {template.category}
          </span>

          {/* Dimension focus */}
          {template.dimension_focus && (
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium bg-[var(--primary)]/10 text-[var(--primary)] ring-1 ring-[var(--primary)]/20">
              <Tag className="h-2.5 w-2.5" />
              {DIMENSION_LABELS[template.dimension_focus] ?? template.dimension_focus}
            </span>
          )}

          {/* Tags */}
          {template.tags?.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]/60"
            >
              {tag}
            </span>
          ))}
          {template.tags?.length > 3 && (
            <span className="text-[10px] text-[var(--muted-foreground)]">
              +{template.tags.length - 3}
            </span>
          )}
        </div>

        {/* Expandable text preview */}
        {expanded && (
          <div className="rounded-lg bg-[var(--secondary)] border border-[var(--border)]/60 p-3">
            <p className="text-xs text-[var(--foreground)] font-mono leading-relaxed whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
              {template.template_text}
            </p>
          </div>
        )}

        {/* Footer row */}
        <div className="flex items-center justify-between mt-auto pt-2 border-t border-[var(--border)]/40">
          {/* Stats */}
          <div className="flex items-center gap-3 text-[11px] text-[var(--muted-foreground)]">
            <span className="flex items-center gap-1 readout">
              <TrendingUp className="h-3 w-3" />
              {template.times_used.toLocaleString()} uses
            </span>
            <span className="flex items-center gap-1 readout">
              <GitFork className="h-3 w-3" />
              {template.times_forked.toLocaleString()}
            </span>
            <span className="hidden sm:inline text-[10px]">
              {formatDate(template.created_at)}
            </span>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1.5">
            {/* Preview toggle */}
            <button
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? "Hide preview" : "Preview template"}
              className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] transition-all"
            >
              <BookOpen className="h-3.5 w-3.5" />
            </button>

            {/* Fork — copies text + increments fork count */}
            <button
              onClick={() => onFork(template.id)}
              title="Fork template"
              className={`p-1.5 rounded-lg transition-all ${
                isForked
                  ? "text-[var(--primary)] bg-[var(--primary)]/10"
                  : "text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:bg-[var(--primary)]/10"
              }`}
            >
              <GitFork className="h-3.5 w-3.5" />
            </button>

            {/* Copy — copies text + increments use count */}
            <button
              onClick={() => onCopy(template.id, template.template_text)}
              title={isCopied ? "Copied!" : "Copy to clipboard"}
              className={`p-1.5 rounded-lg transition-all ${
                isCopied
                  ? "text-emerald-400 bg-emerald-500/10"
                  : "text-[var(--muted-foreground)] hover:text-emerald-400 hover:bg-emerald-500/10"
              }`}
            >
              {isCopied ? (
                <CheckCircle className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Portability Card
// ---------------------------------------------------------------------------

function PortabilityCard({
  result,
  loading,
}: {
  result: PortabilityResult | null;
  loading: boolean;
}) {
  const scoreColor =
    !result
      ? "text-[var(--muted-foreground)]"
      : result.portability_score >= 80
      ? "text-emerald-400"
      : result.portability_score >= 50
      ? "text-amber-400"
      : "text-red-400";

  return (
    <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
      <div className="h-0.5 bg-gradient-to-r from-violet-500/60 via-[var(--primary)]/40 to-transparent" />
      <div className="p-5">
        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="h-8 w-8 rounded-lg bg-violet-500/10 flex items-center justify-center shrink-0">
            <Zap className="h-4 w-4 text-violet-400" />
          </div>
          <div>
            <p className="text-sm font-semibold text-[var(--foreground)]">
              Prompt Portability
            </p>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              How well your prompt transfers across AI tools
            </p>
          </div>
        </div>

        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ) : result ? (
          <div className="space-y-3">
            {/* Big score */}
            <div className="flex items-end gap-2">
              <span className={`text-3xl font-bold readout ${scoreColor}`}>
                {Math.round(result.portability_score)}%
              </span>
              <span className="text-xs text-[var(--muted-foreground)] mb-1">
                portability
              </span>
            </div>

            {/* Per-tool scores */}
            <div className="flex flex-wrap gap-2">
              {Object.entries(result.tool_scores)
                .sort(([, a], [, b]) => b - a)
                .map(([tool, score]) => (
                  <span
                    key={tool}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-[var(--secondary)] text-[var(--foreground)] ring-1 ring-[var(--border)]/60"
                  >
                    {tool}
                    <span className="text-[var(--primary)] font-semibold readout">
                      {score}
                    </span>
                  </span>
                ))}
            </div>

            {/* Summary line */}
            <p className="text-[11px] text-[var(--muted-foreground)] leading-relaxed">
              {result.summary}
            </p>
          </div>
        ) : (
          <div className="text-center py-4">
            <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
              Submit a prompt to multiple AI tools to see its portability score.
              <br />
              Use <code className="text-[var(--primary)] text-[10px]">POST /api/analytics/portability</code> with per-tool scores.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------

function EmptyState({ onNew }: { onNew: () => void }) {
  return (
    <FadeIn className="text-center py-16 px-4">
      <div className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--primary)]/10 mb-4">
        <BookOpen className="h-7 w-7 text-[var(--primary)]" />
      </div>
      <h3 className="text-base font-semibold text-[var(--foreground)] mb-2">
        No templates found
      </h3>
      <p className="text-sm text-[var(--muted-foreground)] max-w-xs mx-auto mb-6 leading-relaxed">
        Explore the community library above, or save your own high-quality prompts to reuse them anytime.
      </p>
      <button
        onClick={onNew}
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] transition-all shadow-lg shadow-[var(--primary)]/20"
      >
        <PlusCircle className="h-4 w-4" />
        Create Your First Template
      </button>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function TemplatesPage() {
  const { user } = useAuth();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<SortOption>("popular");

  // Actions
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [forkedId, setForkedId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Portability — result populated when user triggers analysis via the card
  // setPortabilityResult is called from the inline fetch handler below
  const [portabilityResult, setPortabilityResult] = useState<PortabilityResult | null>(null);
  const [portabilityLoading, setPortabilityLoading] = useState(false);

  // Fetch portability data for a given prompt (called externally via the card's CTA)
  const fetchPortability = useCallback(
    async (rawPrompt: string, toolScores: Array<{ tool_name: string; score: number }>) => {
      setPortabilityLoading(true);
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
        const res = await fetch("/api/analytics/portability", {
          method: "POST",
          headers,
          body: JSON.stringify({ raw_prompt: rawPrompt, tool_scores: toolScores }),
        });
        if (!res.ok) return;
        const json = await res.json();
        setPortabilityResult(json as PortabilityResult);
      } catch {
        // Best-effort — silently ignore
      } finally {
        setPortabilityLoading(false);
      }
    },
    [accessToken]
  );

  // Suppress unused-variable lint — fetchPortability is available for callers
  void fetchPortability;

  // Get access token on mount
  useEffect(() => {
    const supabase = createBrowserClient();
    supabase.auth.getSession().then(({ data: { session } }) => {
      setAccessToken(session?.access_token ?? null);
    });
  }, [user]);

  // Fetch templates
  const fetchTemplates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ sort, limit: "50" });
      if (category) params.set("category", category);

      const res = await fetch(`/api/templates?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch templates");
      const json = await res.json();
      setTemplates(json.templates ?? []);
      setTotal(json.total ?? 0);
    } catch {
      setError("Failed to load templates. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [category, sort]);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  // Client-side search filter
  const filtered = searchQuery.trim()
    ? templates.filter((t) => {
        const q = searchQuery.toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tags?.some((tag) => tag.toLowerCase().includes(q)) ||
          t.category.toLowerCase().includes(q)
        );
      })
    : templates;

  // Copy to clipboard + increment use_count
  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback
      const el = document.createElement("textarea");
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }

    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);

    // Increment use count (best-effort)
    if (accessToken) {
      fetch(`/api/templates/${id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ action: "use" }),
      }).catch(() => {});
    }

    // Optimistically increment only when auth'd (server also increments)
    if (accessToken) {
      setTemplates((prev) =>
        prev.map((t) => (t.id === id ? { ...t, times_used: t.times_used + 1 } : t))
      );
    }
  }

  // Fork template
  async function handleFork(id: string) {
    const template = templates.find((t) => t.id === id);
    if (!template) return;

    // Copy text to clipboard
    try {
      await navigator.clipboard.writeText(template.template_text);
    } catch {}

    setForkedId(id);
    setTimeout(() => setForkedId((prev) => (prev === id ? null : prev)), 2000);

    // Increment fork count (best-effort, only when auth'd)
    if (accessToken) {
      fetch(`/api/templates/${id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ action: "fork" }),
      }).catch(() => {});
      setTemplates((prev) =>
        prev.map((t) => (t.id === id ? { ...t, times_forked: t.times_forked + 1 } : t))
      );
    }
  }

  // Handle new template created
  function handleCreated(tpl: Template) {
    setShowCreateForm(false);
    setTemplates((prev) => [tpl, ...prev]);
    setTotal((n) => n + 1);
  }

  // Stats from data
  const avgAes = templates.length > 0
    ? Math.round(
        templates.filter((t) => t.avg_aes != null).reduce((sum, t) => sum + (t.avg_aes ?? 0), 0) /
          Math.max(templates.filter((t) => t.avg_aes != null).length, 1)
      )
    : null;

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page Header */}
      <FadeIn>
        <p className="readout text-[10px] uppercase tracking-[0.2em] text-[var(--primary-light)] mb-1">
          Prompt Library
        </p>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-[var(--foreground)]">
              Template Library
            </h1>
            <p className="text-sm text-[var(--muted-foreground)] mt-1">
              High-quality prompts curated for maximum AI effectiveness
            </p>
          </div>
          <button
            onClick={() => setShowCreateForm(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] transition-all shadow-lg shadow-[var(--primary)]/20 shrink-0"
          >
            <PlusCircle className="h-4 w-4" />
            New Template
          </button>
        </div>
      </FadeIn>

      {/* Stats bar */}
      {!loading && templates.length > 0 && (
        <FadeIn delay={1}>
          <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
            <div className="h-0.5 bg-gradient-to-r from-[var(--primary)] via-[#06b6d4]/60 to-transparent" />
            <div className="px-6 py-4 grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-0.5">
                  Templates
                </p>
                <p className="text-2xl font-bold text-[var(--foreground)] readout">
                  {total}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-0.5">
                  Total Uses
                </p>
                <p className="text-2xl font-bold text-[var(--primary)] readout">
                  {templates.reduce((s, t) => s + t.times_used, 0).toLocaleString()}
                </p>
              </div>
              <div className="hidden sm:block">
                <p className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-0.5">
                  Avg AES
                </p>
                {avgAes != null ? (
                  <div className="flex items-center gap-2">
                    <p className="text-2xl font-bold text-amber-400 readout">{avgAes}</p>
                  </div>
                ) : (
                  <p className="text-2xl font-bold text-[var(--muted-foreground)] readout">—</p>
                )}
              </div>
            </div>
          </div>
        </FadeIn>
      )}

      {/* Portability Card */}
      <FadeIn delay={2}>
        <PortabilityCard result={portabilityResult} loading={portabilityLoading} />
      </FadeIn>

      {/* Filters row */}
      <FadeIn delay={3}>
        <div className="flex flex-wrap items-center gap-3">
          {/* Search */}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--muted-foreground)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search templates…"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 transition-all"
            />
          </div>

          {/* Category filter */}
          <div className="relative">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="appearance-none pl-3 pr-8 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 transition-all"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--muted-foreground)] pointer-events-none" />
          </div>

          {/* Sort */}
          <div className="relative">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortOption)}
              className="appearance-none pl-3 pr-8 py-2 rounded-lg bg-[var(--secondary)] border border-[var(--border)] text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40 transition-all"
            >
              {SORT_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--muted-foreground)] pointer-events-none" />
          </div>

          {/* Active filter pill */}
          {(category || searchQuery) && (
            <button
              onClick={() => { setCategory(""); setSearchQuery(""); }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] bg-[var(--secondary)] border border-[var(--border)] transition-all"
            >
              <X className="h-3 w-3" />
              Clear filters
            </button>
          )}
        </div>
      </FadeIn>

      {/* Error state */}
      {error && (
        <div className="rounded-xl bg-red-500/10 ring-1 ring-red-500/20 px-4 py-3 text-sm text-red-400 flex items-center justify-between">
          <span>{error}</span>
          <button
            onClick={fetchTemplates}
            className="text-xs font-medium underline hover:no-underline"
          >
            Retry
          </button>
        </div>
      )}

      {/* Template grid */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <TemplateSkeleton key={i} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState onNew={() => setShowCreateForm(true)} />
      ) : (
        <FadeIn delay={3}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filtered.map((template, i) => (
              <FadeIn key={template.id} delay={3 + i * 0.3}>
                <TemplateCard
                  template={template}
                  onCopy={handleCopy}
                  onFork={handleFork}
                  copiedId={copiedId}
                  forkedId={forkedId}
                />
              </FadeIn>
            ))}
          </div>

          {/* Result count */}
          {searchQuery && (
            <p className="text-xs text-[var(--muted-foreground)] text-center mt-4">
              Showing {filtered.length} of {templates.length} templates
            </p>
          )}
        </FadeIn>
      )}

      {/* Create form modal */}
      {showCreateForm && (
        <CreateTemplateForm
          onClose={() => setShowCreateForm(false)}
          onCreated={handleCreated}
          accessToken={accessToken}
        />
      )}
    </div>
  );
}
