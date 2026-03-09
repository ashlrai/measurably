import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--background)] overflow-hidden relative">
      {/* Atmospheric background */}
      <div className="absolute inset-0 hero-atmos" aria-hidden="true" />
      <div className="absolute inset-0 grid-pattern" aria-hidden="true" />
      <div className="absolute inset-0 noise-overlay" aria-hidden="true" />

      {/* Floating particles */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        <div className="absolute top-1/4 left-[15%] w-1.5 h-1.5 rounded-full bg-[#0d9488]/40 animate-particle-1" />
        <div className="absolute top-1/3 right-[20%] w-1 h-1 rounded-full bg-[#22d3ee]/30 animate-particle-2" />
        <div className="absolute top-2/3 left-[60%] w-1.5 h-1.5 rounded-full bg-[#10b981]/30 animate-particle-3" />
      </div>

      <div className="relative z-10 text-center max-w-lg px-6 animate-fade-in">
        {/* Broken score ring */}
        <div className="relative w-48 h-48 mx-auto mb-8">
          <div className="absolute inset-0 rounded-full bg-[#0d9488]/[0.06] blur-3xl animate-beacon" />
          <svg viewBox="0 0 200 200" className="w-full h-full score-ring-glow">
            {/* Track */}
            <circle
              cx="100" cy="100" r="85"
              fill="none"
              stroke="rgba(255,255,255,0.04)"
              strokeWidth="4"
            />
            {/* Broken arc segments — deliberately fragmented */}
            <circle
              cx="100" cy="100" r="85"
              fill="none"
              stroke="url(#grad404)"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray="80 40 120 50 60 184"
              transform="rotate(-90 100 100)"
              className="animate-ring-rotate"
              style={{ animationDuration: "25s" }}
            />
            {/* Inner ring — glitched */}
            <circle
              cx="100" cy="100" r="72"
              fill="none"
              stroke="rgba(255,255,255,0.02)"
              strokeWidth="1.5"
              strokeDasharray="30 20 50 30"
            />
            {/* Score text */}
            <text
              x="100" y="92" textAnchor="middle"
              fill="var(--foreground)" fontSize="42" fontWeight="700"
              fontFamily="var(--font-sans)"
              className="animate-score-count"
            >
              404
            </text>
            <text
              x="100" y="118" textAnchor="middle"
              fill="var(--muted-foreground)" fontSize="9"
              letterSpacing="0.25em" fontFamily="var(--font-mono)"
            >
              NOT FOUND
            </text>
            <defs>
              <linearGradient id="grad404" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0d9488" />
                <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.6" />
                <stop offset="100%" stopColor="#ef4444" stopOpacity="0.4" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        <h1 className="text-2xl font-bold text-[var(--foreground)] mb-3">
          This page doesn&apos;t exist
        </h1>
        <p className="text-[var(--muted-foreground)] mb-8 leading-relaxed">
          The route you&apos;re looking for has been moved, deleted, or never existed.
          Your AES score is unaffected.
        </p>

        <div className="flex items-center justify-center gap-4">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:brightness-110 transition-all animate-pulse-glow"
          >
            Go to Dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-white/10 text-[var(--foreground)] text-sm font-medium hover:border-white/20 hover:bg-white/[0.02] transition-all"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
