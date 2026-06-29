"use client";

import { useState, useRef, useCallback } from "react";
import {
  Upload,
  FileJson,
  FileText,
  MessageSquare,
  Terminal,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ChevronDown,
  ChevronUp,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ImportFormat = "json" | "csv" | "chatgpt" | "claude";

interface ImportResult {
  imported: number;
  scored: number;
  errors: { index: number; error: string }[];
  earliestDate: string | null;
  latestDate: string | null;
  avgScore: number | null;
  duplicatesRemoved: number;
  format: ImportFormat;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Format descriptors
// ---------------------------------------------------------------------------

const FORMAT_INFO: Record<
  ImportFormat,
  { label: string; icon: React.ComponentType<{ className?: string }>; description: string; example: string }
> = {
  json: {
    label: "JSON Array",
    icon: FileJson,
    description: 'Array of { prompt, timestamp?, tool?, metadata? } objects',
    example: '[{"prompt":"Explain recursion","tool":"claude","timestamp":"2026-01-01T10:00:00Z"}]',
  },
  csv: {
    label: "CSV",
    icon: FileText,
    description: 'Header row with "prompt" column; optional: timestamp, tool, tags, categories',
    example: "prompt,timestamp,tool\nExplain recursion,2026-01-01T10:00:00Z,claude",
  },
  chatgpt: {
    label: "ChatGPT Export",
    icon: MessageSquare,
    description: "Paste the contents of conversations.json from your ChatGPT data export",
    example: '[{"title":"My conv","mapping":{"n1":{"message":{"author":{"role":"user"},"content":{"parts":["Hi"]}}}}}}]',
  },
  claude: {
    label: "Claude Transcript",
    icon: Terminal,
    description: "JSON array or JSONL of {role, content, timestamp?} turn objects from a Claude session",
    example: '[{"role":"user","content":"Help me debug this","timestamp":"2026-01-01T10:00:00Z"}]',
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

function clamp(text: string, max = 120): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function FormatCard({
  format,
  selected,
  onSelect,
}: {
  format: ImportFormat;
  selected: boolean;
  onSelect: () => void;
}) {
  const info = FORMAT_INFO[format];
  const Icon = info.icon;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full text-left rounded-xl p-4 border transition-all duration-200 ${
        selected
          ? "border-[var(--primary)] bg-[var(--primary)]/5"
          : "border-[var(--border)] bg-[var(--secondary)]/30 hover:border-[var(--primary)]/40"
      }`}
    >
      <div className="flex items-center gap-3">
        <div
          className={`h-8 w-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
            selected ? "bg-[var(--primary)]/10" : "bg-[var(--secondary)]"
          }`}
        >
          <Icon
            className={`h-4 w-4 ${
              selected ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"
            }`}
          />
        </div>
        <div className="min-w-0">
          <p
            className={`text-sm font-semibold ${
              selected ? "text-[var(--primary)]" : "text-[var(--foreground)]"
            }`}
          >
            {info.label}
          </p>
          <p className="text-xs text-[var(--muted-foreground)] leading-snug mt-0.5 line-clamp-2">
            {info.description}
          </p>
        </div>
      </div>
    </button>
  );
}

function ExamplePreview({ format }: { format: ImportFormat }) {
  const info = FORMAT_INFO[format];
  return (
    <div className="rounded-lg bg-[var(--secondary)]/40 border border-[var(--border)]/60 p-3">
      <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider font-semibold mb-2">
        Format example
      </p>
      <pre className="text-[11px] text-[var(--foreground)]/80 whitespace-pre-wrap break-all leading-relaxed font-mono">
        {info.example}
      </pre>
    </div>
  );
}

function ResultBanner({ result, onDismiss }: { result: ImportResult; onDismiss: () => void }) {
  const [showErrors, setShowErrors] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);

  const hasErrors = result.errors.length > 0;
  const hasWarnings = result.warnings.length > 0;

  return (
    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-5 space-y-3">
      {/* Header row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 text-emerald-400 flex-shrink-0" />
          <span className="text-sm font-semibold text-emerald-400">
            Import complete
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: "Imported", value: result.imported },
          { label: "Scored",   value: result.scored },
          { label: "Avg Score", value: result.avgScore !== null ? result.avgScore.toFixed(1) : "—" },
          { label: "Format",   value: FORMAT_INFO[result.format].label },
        ].map(({ label, value }) => (
          <div
            key={label}
            className="rounded-lg bg-[var(--secondary)]/30 border border-[var(--border)]/50 p-3 text-center"
          >
            <p className="text-lg font-bold text-[var(--foreground)]">{value}</p>
            <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider font-medium mt-0.5">
              {label}
            </p>
          </div>
        ))}
      </div>

      {/* Date range */}
      {result.earliestDate && result.latestDate && (
        <p className="text-xs text-[var(--muted-foreground)]">
          Date range:{" "}
          <span className="text-[var(--foreground)]">
            {formatDate(result.earliestDate)}
          </span>
          {result.earliestDate !== result.latestDate && (
            <>
              {" "}–{" "}
              <span className="text-[var(--foreground)]">
                {formatDate(result.latestDate)}
              </span>
            </>
          )}
        </p>
      )}

      {/* Duplicates removed */}
      {result.duplicatesRemoved > 0 && (
        <p className="text-xs text-[var(--muted-foreground)]">
          <span className="text-amber-400">{result.duplicatesRemoved}</span> duplicate
          {result.duplicatesRemoved !== 1 ? "s" : ""} removed
        </p>
      )}

      {/* Warnings */}
      {hasWarnings && (
        <div>
          <button
            type="button"
            onClick={() => setShowWarnings((v) => !v)}
            className="flex items-center gap-1.5 text-xs text-amber-400 hover:text-amber-300 transition-colors"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            {result.warnings.length} warning{result.warnings.length !== 1 ? "s" : ""}
            {showWarnings ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
          {showWarnings && (
            <ul className="mt-2 space-y-1">
              {result.warnings.map((w, i) => (
                <li key={i} className="text-xs text-amber-400/80">
                  {w}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Errors */}
      {hasErrors && (
        <div>
          <button
            type="button"
            onClick={() => setShowErrors((v) => !v)}
            className="flex items-center gap-1.5 text-xs text-red-400 hover:text-red-300 transition-colors"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            {result.errors.length} error{result.errors.length !== 1 ? "s" : ""}
            {showErrors ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
          {showErrors && (
            <ul className="mt-2 space-y-1">
              {result.errors.slice(0, 20).map(({ index, error }) => (
                <li key={index} className="text-xs text-red-400/80">
                  Row {index}: {clamp(error)}
                </li>
              ))}
              {result.errors.length > 20 && (
                <li className="text-xs text-[var(--muted-foreground)]">
                  …and {result.errors.length - 20} more
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ImportContent() {
  const { session } = useAuth();

  const [selectedFormat, setSelectedFormat] = useState<ImportFormat>("json");
  const [content, setContent] = useState("");
  const [dedup, setDedup] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // File upload
  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        setContent(text);
        setError(null);
        setResult(null);
        // Auto-detect format from file extension
        if (file.name.endsWith(".csv")) setSelectedFormat("csv");
        else if (file.name.endsWith(".json")) {
          // Let detection run on submit
        }
      } catch {
        setError("Could not read file.");
      }
      // Reset so the same file can be re-selected
      e.target.value = "";
    },
    []
  );

  // Submit
  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!content.trim()) {
        setError("Please paste or upload content to import.");
        return;
      }
      if (!session?.access_token) {
        setError("You must be logged in to import prompts.");
        return;
      }

      setLoading(true);
      setError(null);
      setResult(null);

      try {
        const res = await fetch("/api/batch-import-prompts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            content,
            format: selectedFormat,
            dedup,
          }),
        });

        const json = await res.json();

        if (!res.ok) {
          setError(json.error ?? "Import failed.");
          return;
        }

        setResult(json as ImportResult);
        setContent("");
      } catch (fetchErr) {
        setError(`Network error: ${(fetchErr as Error).message}`);
      } finally {
        setLoading(false);
      }
    },
    [content, selectedFormat, dedup, session?.access_token]
  );

  const clearAll = useCallback(() => {
    setContent("");
    setError(null);
    setResult(null);
  }, []);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-base font-bold text-[var(--foreground)] tracking-tight">
          Bulk Import Prompts
        </h2>
        <p className="text-xs text-[var(--muted-foreground)] mt-1">
          Retroactively score prompts from JSON, CSV, ChatGPT, or Claude exports.
          Up to 500 prompts per import.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Format selector */}
        <fieldset>
          <legend className="text-xs font-semibold text-[var(--muted-foreground)] uppercase tracking-wider mb-3">
            Format
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(Object.keys(FORMAT_INFO) as ImportFormat[]).map((fmt) => (
              <FormatCard
                key={fmt}
                format={fmt}
                selected={selectedFormat === fmt}
                onSelect={() => {
                  setSelectedFormat(fmt);
                  setError(null);
                }}
              />
            ))}
          </div>
        </fieldset>

        {/* Example preview */}
        <ExamplePreview format={selectedFormat} />

        {/* Content input */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="import-content"
              className="text-xs font-semibold text-[var(--muted-foreground)] uppercase tracking-wider"
            >
              Content
            </label>
            <div className="flex items-center gap-2">
              {content && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="text-xs text-[var(--muted-foreground)] hover:text-red-400 transition-colors flex items-center gap-1"
                >
                  <X className="h-3 w-3" />
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-xs text-[var(--primary)] hover:opacity-80 transition-opacity flex items-center gap-1"
              >
                <Upload className="h-3 w-3" />
                Upload file
              </button>
            </div>
          </div>
          <textarea
            id="import-content"
            ref={textareaRef}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setError(null);
            }}
            placeholder={`Paste your ${FORMAT_INFO[selectedFormat].label} content here…`}
            rows={10}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] p-3 font-mono resize-y focus:outline-none focus:border-[var(--primary)]/50 transition-colors"
            disabled={loading}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv,.txt,.jsonl"
            className="hidden"
            onChange={handleFileChange}
          />
          {content && (
            <p className="text-[10px] text-[var(--muted-foreground)]">
              {content.length.toLocaleString()} characters
            </p>
          )}
        </div>

        {/* Options */}
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dedup}
              onChange={(e) => setDedup(e.target.checked)}
              className="rounded border-[var(--border)] text-[var(--primary)] focus:ring-[var(--primary)]"
              disabled={loading}
            />
            <span className="text-xs text-[var(--foreground)]">
              Remove duplicate prompts
            </span>
          </label>
        </div>

        {/* Error */}
        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/5 p-3">
            <AlertTriangle className="h-4 w-4 text-red-400 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-red-400">{error}</p>
          </div>
        )}

        {/* Submit */}
        <button
          type="submit"
          disabled={loading || !content.trim()}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-[var(--primary)] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 transition-opacity"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Importing…
            </>
          ) : (
            <>
              <Upload className="h-4 w-4" />
              Import & Score
            </>
          )}
        </button>
      </form>

      {/* Result */}
      {result && (
        <ResultBanner result={result} onDismiss={() => setResult(null)} />
      )}
    </div>
  );
}
