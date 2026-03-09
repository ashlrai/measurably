"use client";

import ShareScoreCard from "@/components/share-score-card";
import { dimensionScores } from "@/lib/mock-data";

const mockToolBreakdown: Record<string, number> = {
  claude: 72,
  chatgpt: 65,
  cursor: 58,
  gemini: 51,
};

export default function SharePage() {
  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Header */}
      <div className="animate-fade-in">
        <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
          Share
        </p>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Your Score Card</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Share your AI Effectiveness Score with the world
        </p>
      </div>

      {/* Card */}
      <div className="flex justify-center animate-fade-in delay-200">
        <ShareScoreCard
          score={68}
          dimensions={dimensionScores}
          userName="Mason Wyatt"
          toolBreakdown={mockToolBreakdown}
        />
      </div>
    </div>
  );
}
