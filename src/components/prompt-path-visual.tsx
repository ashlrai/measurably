import {
  Check,
  CloudOff,
  Database,
  Gauge,
  Laptop,
  LockKeyhole,
  Terminal,
} from "lucide-react";

const dimensions = [
  ["Specificity", 88],
  ["Context", 79],
  ["Structure", 84],
  ["Iteration", 76],
  ["Efficiency", 91],
  ["Output", 86],
] as const;

export function PromptPathVisual() {
  return (
    <div
      className="relative overflow-hidden rounded-[1.75rem] border border-[var(--border)] bg-[var(--card)] text-left shadow-2xl shadow-[#0d9488]/10"
      role="img"
      aria-label="Diagram showing a prompt scored locally while only derived measurements are available for optional sync"
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3 text-xs text-[var(--muted-foreground)]">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#10b981]" />
          Local measurement path
        </div>
        <span className="font-mono text-[10px]">AES v1</span>
      </div>

      <div className="grid gap-px bg-[var(--border)] lg:grid-cols-[0.86fr_1.2fr_0.86fr]">
        <div className="bg-[var(--card)] p-5 sm:p-6">
          <div className="mb-5 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Terminal className="h-4 w-4 text-[#14b8a6]" />
              Your prompt
            </div>
            <LockKeyhole className="h-4 w-4 text-[var(--muted-foreground)]" />
          </div>
          <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 font-mono text-[11px] leading-5 text-[var(--muted-foreground)]">
            <p className="text-[var(--foreground)]">Plan the release with:</p>
            <p>• explicit acceptance gates</p>
            <p>• rollback evidence</p>
            <p>• platform-specific checks</p>
            <div className="mt-3 h-2 w-4/5 rounded-full bg-[var(--muted)]" />
            <div className="h-2 w-3/5 rounded-full bg-[var(--muted)]" />
          </div>
          <div className="mt-4 flex items-center gap-2 text-xs text-[var(--primary-dark)]">
            <Check className="h-3.5 w-3.5" />
            Read only for scoring
          </div>
        </div>

        <div className="relative bg-[var(--card)] p-5 sm:p-6">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(20,184,166,0.12),transparent_55%)]" />
          <div className="relative">
            <div className="mb-5 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Gauge className="h-4 w-4 text-[#14b8a6]" />
                On-device score
              </div>
              <span className="rounded-full bg-[#10b981]/10 px-2 py-1 text-[10px] font-medium text-[var(--primary-dark)]">
                No network required
              </span>
            </div>
            <div className="mb-6 flex items-end gap-2">
              <span className="font-display text-6xl font-semibold tracking-[-0.06em]">84</span>
              <span className="pb-2 text-sm text-[var(--muted-foreground)]">/ 100</span>
            </div>
            <div className="space-y-3">
              {dimensions.map(([label, score]) => (
                <div key={label} className="grid grid-cols-[72px_1fr_24px] items-center gap-2 text-[10px]">
                  <span className="text-[var(--muted-foreground)]">{label}</span>
                  <div className="h-1 overflow-hidden rounded-full bg-[var(--muted)]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0d9488] to-[#22d3ee]"
                      style={{ width: `${score}%` }}
                    />
                  </div>
                  <span className="font-mono text-[var(--foreground)]">{score}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-[var(--card)] p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2 text-sm font-medium">
            <Database className="h-4 w-4 text-[#8b5cf6]" />
            Optional history
          </div>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2.5">
              <span className="text-[var(--muted-foreground)]">AES score</span>
              <span className="font-mono">84</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2.5">
              <span className="text-[var(--muted-foreground)]">Tool</span>
              <span className="font-mono">codex</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2.5">
              <span className="text-[var(--muted-foreground)]">Prompt text</span>
              <span className="flex items-center gap-1.5 font-medium text-[#b91c1c] dark:text-[#fca5a5]">
                <CloudOff className="h-3.5 w-3.5" />
                blocked
              </span>
            </div>
          </div>
          <p className="mt-4 text-[11px] leading-5 text-[var(--muted-foreground)]">
            Sync is designed around scores and metadata, never prompt bodies as analytics.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3 text-[11px] text-[var(--muted-foreground)]">
        <div className="flex items-center gap-2">
          <Laptop className="h-3.5 w-3.5" />
          macOS · Windows · Linux architecture
        </div>
        <span>Browser · terminal · desktop</span>
      </div>
    </div>
  );
}
