"use client";

import { Info } from "lucide-react";

export function DemoBanner() {
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 flex items-start gap-3 animate-fade-in">
      <Info className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
      <p className="text-sm text-amber-200/80">
        <span className="font-semibold text-amber-300">Demo data</span> — start
        using the extension to see your real metrics.
      </p>
    </div>
  );
}
