"use client";

import { useState } from "react";
import Link from "next/link";
import { Chrome, ArrowRight, X } from "lucide-react";

export function DemoBanner() {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div
      className="relative w-full rounded-xl overflow-hidden animate-fade-in"
      style={{
        background:
          "linear-gradient(135deg, rgba(99,102,241,0.25) 0%, rgba(168,85,247,0.25) 50%, rgba(99,102,241,0.2) 100%)",
      }}
    >
      {/* Subtle top accent line */}
      <div
        className="absolute top-0 left-0 right-0 h-[2px]"
        style={{
          background:
            "linear-gradient(90deg, #6366f1, #a855f7, #6366f1)",
        }}
      />

      <div className="glass-card rounded-xl border border-indigo-500/20 p-5 sm:p-6">
        <button
          onClick={() => setDismissed(true)}
          className="absolute top-3 right-3 p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/5 transition-colors"
          aria-label="Dismiss demo banner"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 pr-8 sm:pr-6">
          {/* Icon */}
          <div className="h-11 w-11 rounded-full bg-indigo-500/20 shadow-[0_0_24px_rgba(99,102,241,0.2)] flex items-center justify-center flex-shrink-0">
            <Chrome className="h-5.5 w-5.5 text-indigo-400" />
          </div>

          {/* Message */}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-[var(--foreground)]">
              You&apos;re viewing sample data
            </p>
            <p className="text-sm text-[var(--muted-foreground)] mt-0.5">
              Install the Chrome extension to start tracking your real AI interactions.
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3 flex-shrink-0">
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
                background: "linear-gradient(135deg, #6366f1, #a855f7)",
                boxShadow: "0 0 20px rgba(99,102,241,0.3)",
              }}
            >
              Get Started
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
