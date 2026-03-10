"use client";

import { useEffect } from "react";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard error:", error);
  }, [error]);

  return (
    <div className="flex-1 flex items-center justify-center p-8">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-red-500/10 flex items-center justify-center">
          <svg
            viewBox="0 0 24 24"
            className="w-8 h-8 text-red-500"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>

        <h2 className="text-xl font-semibold text-[var(--foreground)] mb-2">
          Something went wrong
        </h2>
        <p className="text-sm text-[var(--muted-foreground)] mb-1">
          This section encountered an error. Your data is safe.
        </p>
        {error.digest && (
          <p className="text-[10px] text-[var(--muted-foreground)]/50 mb-6">
            Error ID: {error.digest}
          </p>
        )}

        <div className="flex items-center justify-center gap-3 mt-6">
          <button
            onClick={reset}
            className="px-5 py-2.5 rounded-lg bg-[var(--primary)] text-white text-sm font-medium hover:brightness-110 transition-all"
          >
            Try Again
          </button>
          <a
            href="/dashboard"
            className="px-5 py-2.5 rounded-lg border border-white/10 text-[var(--foreground)] text-sm font-medium hover:border-white/20 hover:bg-white/[0.02] transition-all"
          >
            Back to Overview
          </a>
        </div>
      </div>
    </div>
  );
}
