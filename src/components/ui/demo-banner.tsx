"use client";

import { useState } from "react";
import Link from "next/link";
import { Chrome, ArrowRight, X, CheckCircle2 } from "lucide-react";

export function DemoBanner() {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div
      className="relative w-full rounded-xl overflow-hidden animate-fade-in"
      style={{
        background:
          "linear-gradient(135deg, rgba(13,148,136,0.25) 0%, rgba(34,211,238,0.25) 50%, rgba(13,148,136,0.2) 100%)",
      }}
    >
      {/* Subtle top accent line */}
      <div
        className="absolute top-0 left-0 right-0 h-[2px]"
        style={{
          background:
            "linear-gradient(90deg, #0d9488, #22d3ee, #0d9488)",
        }}
      />

      <div className="glass-card rounded-xl border border-teal-500/20 p-5 sm:p-6">
        <button
          onClick={() => setDismissed(true)}
          className="absolute top-3 right-3 p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/5 transition-colors"
          aria-label="Dismiss demo banner"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="pr-8 sm:pr-6">
          {/* Header */}
          <div className="flex items-center gap-3 mb-4">
            <div className="h-10 w-10 rounded-full bg-teal-500/20 shadow-[0_0_24px_rgba(13,148,136,0.2)] flex items-center justify-center flex-shrink-0">
              <Chrome className="h-5 w-5 text-teal-400" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[var(--foreground)]">
                Get started with real data
              </p>
              <p className="text-xs text-[var(--muted-foreground)]">
                You&apos;re viewing sample data — local scoring is available now
              </p>
            </div>
          </div>

          {/* Steps */}
          <div className="space-y-3 mb-4">
            <StepItem
              number={1}
              title="Open the local web scorer"
              done={false}
              action={
                <Link
                  href="/#try-it"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-400 hover:text-teal-300 transition-colors"
                >
                  Score a prompt
                  <ArrowRight className="h-3 w-3" />
                </Link>
              }
            />
            <StepItem
              number={2}
              title="Paste a non-sensitive prompt for local analysis"
              done={false}
            />
            <StepItem
              number={3}
              title="Review six dimensions and concrete suggestions"
              done={false}
              subtitle="Browser sync remains paused until secure pairing is ready"
            />
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setDismissed(true)}
              className="text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors px-3 py-2 rounded-lg hover:bg-white/5"
            >
              Continue Demo
            </button>
            <Link
              href="/onboarding"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 hover:scale-[1.02]"
              style={{
                background: "linear-gradient(135deg, #0d9488, #22d3ee)",
                boxShadow: "0 0 20px rgba(13,148,136,0.3)",
              }}
            >
              Full Setup Guide
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function StepItem({
  number,
  title,
  done,
  subtitle,
  action,
}: {
  number: number;
  title: string;
  done: boolean;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex-shrink-0 mt-0.5">
        {done ? (
          <CheckCircle2 className="h-4.5 w-4.5 text-emerald-400" />
        ) : (
          <div className="h-[18px] w-[18px] rounded-full border-2 border-teal-500/40 flex items-center justify-center">
            <span className="text-[9px] font-bold text-teal-400">{number}</span>
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className={`text-xs font-medium ${done ? "text-[var(--muted-foreground)] line-through" : "text-[var(--foreground)]"}`}>
          {title}
        </p>
        {subtitle && (
          <p className="text-[10px] text-[var(--muted-foreground)] mt-0.5">{subtitle}</p>
        )}
        {action && <div className="mt-1.5">{action}</div>}
      </div>
    </div>
  );
}
