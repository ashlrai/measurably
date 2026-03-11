"use client";

import Link from "next/link";
import type { DimensionScores } from "@/lib/mock-data";
import {
  DIMENSION_COLORS,
  DIMENSION_LABELS,
  DIMENSION_KEYS,
  type DimensionKey,
} from "@/lib/dimension-colors";

type DimensionBarsProps = {
  scores: DimensionScores;
  showImproveLinks?: boolean;
  compact?: boolean;
};

export function DimensionBars({ scores, showImproveLinks = false, compact = false }: DimensionBarsProps) {
  return (
    <div className={`flex flex-col ${compact ? "gap-2" : "gap-3"}`}>
      {DIMENSION_KEYS.map((key) => {
        const score = scores[key];
        const color = DIMENSION_COLORS[key];
        const label = DIMENSION_LABELS[key];
        const isWeak = score < 70;

        return (
          <div key={key} className="flex items-center gap-3">
            <span
              className={`${compact ? "text-[10px] w-16" : "text-xs w-20"} font-medium truncate`}
              style={{ color: isWeak && showImproveLinks ? "#f59e0b" : "var(--muted-foreground)" }}
            >
              {label.split(" ")[0]}
            </span>
            <div className="flex-1 h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
              <div
                className="h-full rounded-full animate-bar-grow"
                style={{
                  width: `${score}%`,
                  background: `linear-gradient(90deg, ${color}, ${color}cc)`,
                }}
              />
            </div>
            <span
              className={`${compact ? "text-[10px]" : "text-xs"} font-bold tabular-nums w-7 text-right`}
              style={{ color }}
            >
              {score}
            </span>
            {showImproveLinks && isWeak && (
              <Link
                href="/dashboard/insights"
                className="text-[10px] font-semibold text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap"
              >
                Improve
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}
