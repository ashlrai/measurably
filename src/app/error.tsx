"use client";

import { useEffect } from "react";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled error:", error);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--background)] overflow-hidden relative">
      {/* Atmospheric background */}
      <div className="absolute inset-0 hero-atmos" aria-hidden="true" />
      <div className="absolute inset-0 noise-overlay" aria-hidden="true" />

      {/* Warning pulse */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full pointer-events-none" aria-hidden="true">
        <div className="absolute inset-0 rounded-full bg-red-500/[0.03] animate-beacon" />
        <div className="absolute inset-[15%] rounded-full bg-red-500/[0.02] animate-beacon" style={{ animationDelay: "0.8s" }} />
      </div>

      <div className="relative z-10 text-center max-w-lg px-6 animate-fade-in">
        {/* Error ring */}
        <div className="relative w-40 h-40 mx-auto mb-8">
          <svg viewBox="0 0 200 200" className="w-full h-full">
            {/* Track */}
            <circle
              cx="100" cy="100" r="85"
              fill="none"
              stroke="rgba(255,255,255,0.04)"
              strokeWidth="4"
            />
            {/* Error arc — pulsing red/amber */}
            <circle
              cx="100" cy="100" r="85"
              fill="none"
              stroke="url(#gradErr)"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray="200 334"
              transform="rotate(-90 100 100)"
              className="error-ring-pulse"
            />
            {/* Exclamation mark */}
            <rect x="96" y="68" width="8" height="40" rx="4" fill="var(--foreground)" opacity="0.9" />
            <circle cx="100" cy="126" r="5" fill="var(--foreground)" opacity="0.9" />
            <defs>
              <linearGradient id="gradErr" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ef4444" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        <h1 className="text-2xl font-bold text-[var(--foreground)] mb-3">
          Something went wrong
        </h1>
        <p className="text-[var(--muted-foreground)] mb-2 leading-relaxed">
          An unexpected error occurred. This has been logged and we&apos;re on it.
        </p>
        {error.digest && (
          <p className="readout text-[10px] text-[var(--muted-foreground)]/50 mb-8">
            Error ID: {error.digest}
          </p>
        )}

        <div className="flex items-center justify-center gap-4">
          <button
            onClick={reset}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:brightness-110 transition-all animate-pulse-glow"
          >
            Try Again
          </button>
          <a
            href="/dashboard"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-white/10 text-[var(--foreground)] text-sm font-medium hover:border-white/20 hover:bg-white/[0.02] transition-all"
          >
            Dashboard
          </a>
        </div>
      </div>
    </div>
  );
}
