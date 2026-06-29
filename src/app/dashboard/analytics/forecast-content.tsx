"use client";

import { useState, useEffect, useCallback } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  CheckCircle,
  Activity,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import { DIMENSION_COLORS } from "@/lib/dimension-colors";
import type { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DIMENSION_LABELS: Record<DimensionKey, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

// ---------------------------------------------------------------------------
// Types (mirrors the API response)
// ---------------------------------------------------------------------------

interface ForecastPoint {
  day: number;
  prediction: number;
  confidence: number;
}

interface DimensionForecast {
  dimension: DimensionKey;
  currentScore: number;
  predictedScores: ForecastPoint[];
  trendVector: number;
  interceptDate: string | null;
  volatility: number;
  hasSufficientData: boolean;
  thirtyDayAverage: number | null;
  needsRecoveryCoaching: boolean;
}

// ---------------------------------------------------------------------------
// Trend sparkline (pure SVG, no recharts dep needed for this minimal view)
// ---------------------------------------------------------------------------

function TrendSparkline({
  points,
  color,
  currentScore,
}: {
  points: ForecastPoint[];
  color: string;
  currentScore: number;
}) {
  if (points.length === 0) return null;

  const allValues = [currentScore, ...points.map((p) => p.prediction)];
  const minV = Math.max(0, Math.min(...allValues) - 5);
  const maxV = Math.min(100, Math.max(...allValues) + 5);
  const range = maxV - minV || 1;

  const width = 200;
  const height = 60;
  const pad = 4;

  const toX = (i: number) =>
    pad + ((i / (allValues.length - 1)) * (width - pad * 2));
  const toY = (v: number) =>
    height - pad - ((v - minV) / range) * (height - pad * 2);

  const pathD = allValues
    .map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
    .join(" ");

  const forecastStart = toX(1);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full"
      style={{ height }}
      aria-hidden="true"
    >
      {/* Forecast region shading */}
      <rect
        x={forecastStart}
        y={0}
        width={width - forecastStart}
        height={height}
        fill={color}
        fillOpacity={0.06}
      />
      {/* Dashed divider between current and forecast */}
      <line
        x1={forecastStart}
        y1={0}
        x2={forecastStart}
        y2={height}
        stroke={color}
        strokeWidth={1}
        strokeDasharray="3 3"
        strokeOpacity={0.4}
      />
      {/* Trend line */}
      <path
        d={pathD}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Current score dot */}
      <circle
        cx={toX(0)}
        cy={toY(currentScore)}
        r={3}
        fill={color}
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Individual dimension forecast card
// ---------------------------------------------------------------------------

function ForecastCard({
  forecast,
  index,
}: {
  forecast: DimensionForecast;
  index: number;
}) {
  const reducedMotion = useReducedMotion();
  const color = DIMENSION_COLORS[forecast.dimension] ?? "#14b8a6";
  const label = DIMENSION_LABELS[forecast.dimension];

  const day14 = forecast.predictedScores.find((p) => p.day === 14)
    ?? forecast.predictedScores[forecast.predictedScores.length - 1];

  const trendIcon =
    forecast.trendVector > 0.5 ? (
      <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
    ) : forecast.trendVector < -0.5 ? (
      <TrendingDown className="h-3.5 w-3.5 text-red-400" />
    ) : (
      <Minus className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
    );

  const slopeLabel =
    forecast.trendVector > 0.5
      ? "Improving"
      : forecast.trendVector < -0.5
      ? "Declining"
      : "Stable";

  const slopeClass =
    forecast.trendVector > 0.5
      ? "text-emerald-400 bg-emerald-500/10 ring-emerald-500/20"
      : forecast.trendVector < -0.5
      ? "text-red-400 bg-red-500/10 ring-red-500/20"
      : "text-[var(--muted-foreground)] bg-[var(--secondary)] ring-[var(--border)]";

  if (!forecast.hasSufficientData) {
    return (
      <motion.div
        className="gradient-border-card glass-card rounded-xl overflow-hidden opacity-60"
        initial={reducedMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 0.6, y: 0 }}
        transition={{ delay: index * 0.05 }}
      >
        <div className="h-0.5" style={{ background: color }} />
        <div className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-semibold text-[var(--foreground)]">{label}</h4>
            <span className="text-xs text-[var(--muted-foreground)]">Insufficient data</span>
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            Score at least 5 prompts to unlock forecasting for this dimension.
          </p>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      className="gradient-border-card glass-card rounded-xl overflow-hidden"
      initial={reducedMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="h-0.5" style={{ background: `linear-gradient(90deg, ${color}, ${color}66, transparent)` }} />
      <div className="p-5">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <h4 className="text-sm font-semibold text-[var(--foreground)]">{label}</h4>
            {forecast.thirtyDayAverage !== null && (
              <p className="text-[10px] text-[var(--muted-foreground)] mt-0.5">
                30-day avg: <span className="font-medium">{forecast.thirtyDayAverage}</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {forecast.needsRecoveryCoaching && (
              <span className="flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/20">
                <AlertTriangle className="h-3 w-3" />
                Recovery
              </span>
            )}
            <span className={`flex items-center gap-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ${slopeClass}`}>
              {trendIcon}
              {slopeLabel}
            </span>
          </div>
        </div>

        {/* Sparkline */}
        <div className="mb-4">
          <TrendSparkline
            points={forecast.predictedScores}
            color={color}
            currentScore={forecast.currentScore}
          />
          <div className="flex justify-between mt-1">
            <span className="text-[10px] text-[var(--muted-foreground)]">Now</span>
            <span className="text-[10px] text-[var(--muted-foreground)]">14d forecast</span>
          </div>
        </div>

        {/* Stats grid */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-[var(--secondary)]/40 p-2.5">
            <p className="readout text-[9px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] mb-0.5">
              Current
            </p>
            <p className="text-base font-bold text-[var(--foreground)]">
              {forecast.currentScore}
            </p>
          </div>
          <div
            className="rounded-lg p-2.5"
            style={{
              background: `${color}10`,
              boxShadow: `0 0 0 1px ${color}20`,
            }}
          >
            <p className="readout text-[9px] uppercase tracking-[0.1em] mb-0.5" style={{ color: `${color}99` }}>
              14d Forecast
            </p>
            <p className="text-base font-bold" style={{ color }}>
              {day14?.prediction ?? "—"}
            </p>
          </div>
          <div className="rounded-lg bg-[var(--secondary)]/40 p-2.5">
            <p className="readout text-[9px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] mb-0.5">
              Volatility
            </p>
            <p className="text-base font-bold text-[var(--foreground)]">
              {forecast.volatility.toFixed(1)}
            </p>
          </div>
        </div>

        {/* Recovery note */}
        {forecast.needsRecoveryCoaching && (
          <div className="mt-3 rounded-lg bg-amber-500/5 ring-1 ring-amber-500/15 p-3">
            <p className="text-[11px] text-amber-400 font-medium leading-relaxed">
              {forecast.trendVector < 0
                ? `${label} is on a declining trend (${forecast.trendVector.toFixed(2)} pts/session). Consider reviewing your recent prompts for this dimension.`
                : `Your forecasted 14-day score is below your 30-day average. Focus on ${label.toLowerCase()} in your next few prompts.`}
            </p>
            {forecast.interceptDate && (
              <p className="text-[10px] text-amber-400/70 mt-1">
                Projected to reach 0 around {new Date(forecast.interceptDate).toLocaleDateString()}.
              </p>
            )}
          </div>
        )}

        {/* Slope detail */}
        <div className="mt-3 pt-3 border-t border-[var(--border)]/30 flex items-center justify-between text-[10px] text-[var(--muted-foreground)]">
          <span>
            Slope: <span className="font-medium text-[var(--foreground)]">{forecast.trendVector > 0 ? "+" : ""}{forecast.trendVector.toFixed(2)} pts/session</span>
          </span>
          {day14 && (
            <span>
              Confidence: <span className="font-medium text-[var(--foreground)]">{Math.round(day14.confidence * 100)}%</span>
            </span>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

function ForecastCardSkeleton() {
  return (
    <div className="glass-card rounded-xl overflow-hidden">
      <Skeleton className="h-0.5 w-full" />
      <div className="p-5">
        <div className="flex items-center justify-between mb-4">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <Skeleton className="h-[60px] w-full mb-4" />
        <div className="grid grid-cols-3 gap-2">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main content
// ---------------------------------------------------------------------------

export function ForecastContent() {
  const { user } = useAuth();
  const [forecasts, setForecasts] = useState<DimensionForecast[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchForecasts = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    try {
      const supabase = createBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setError("Not authenticated");
        return;
      }

      const results: DimensionForecast[] = [];

      await Promise.all(
        DIMENSION_KEYS.map(async (dim) => {
          try {
            const res = await fetch("/api/ai/forecast-dimension", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.access_token}`,
              },
              body: JSON.stringify({ dimension: dim, horizonDays: 14 }),
            });

            if (res.ok) {
              const data: DimensionForecast = await res.json();
              results.push(data);
            }
          } catch {
            // Silently ignore per-dimension failures
          }
        })
      );

      // Sort to match DIMENSION_KEYS order
      results.sort(
        (a, b) =>
          DIMENSION_KEYS.indexOf(a.dimension) - DIMENSION_KEYS.indexOf(b.dimension)
      );
      setForecasts(results);
    } catch {
      setError("Failed to load forecasts. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchForecasts();
  }, [fetchForecasts]);

  const recoveryCount = forecasts.filter((f) => f.needsRecoveryCoaching).length;

  return (
    <div className="space-y-6">
      {/* Section header */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Activity className="h-4 w-4 text-[var(--primary)]" />
          <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] opacity-60">
            Dimension Forecast
          </p>
        </div>
        <h2 className="text-lg font-bold text-[var(--foreground)]">14-Day Score Predictions</h2>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Linear regression over your last 20–30 sessions. Dashed line marks where forecast begins.
        </p>
      </div>

      {/* Recovery summary banner */}
      {!loading && recoveryCount > 0 && (
        <motion.div
          className="rounded-xl bg-amber-500/5 ring-1 ring-amber-500/20 p-4 flex items-start gap-3"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 flex-shrink-0" />
          <div>
            <p className="text-sm font-semibold text-amber-400">
              {recoveryCount} dimension{recoveryCount > 1 ? "s need" : " needs"} attention
            </p>
            <p className="text-xs text-amber-400/70 mt-0.5">
              {recoveryCount > 1
                ? "These dimensions are trending down or below your 30-day average."
                : "This dimension is trending down or below your 30-day average."}
              {" "}Use the coaching cascade to generate targeted recovery drills.
            </p>
          </div>
        </motion.div>
      )}

      {!loading && recoveryCount === 0 && forecasts.length > 0 && (
        <motion.div
          className="rounded-xl bg-emerald-500/5 ring-1 ring-emerald-500/20 p-4 flex items-start gap-3"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <CheckCircle className="h-4 w-4 text-emerald-400 mt-0.5 flex-shrink-0" />
          <p className="text-sm text-emerald-400">
            All dimensions are stable or improving. Keep it up!
          </p>
        </motion.div>
      )}

      {/* Error state */}
      {error && (
        <div className="rounded-xl bg-red-500/5 ring-1 ring-red-500/20 p-4">
          <p className="text-sm text-red-400">{error}</p>
          <button
            onClick={fetchForecasts}
            className="mt-2 text-xs text-red-400 underline underline-offset-2 hover:no-underline"
          >
            Retry
          </button>
        </div>
      )}

      {/* Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {loading
          ? Array.from({ length: 6 }).map((_, i) => <ForecastCardSkeleton key={i} />)
          : forecasts.map((forecast, i) => (
              <ForecastCard key={forecast.dimension} forecast={forecast} index={i} />
            ))}
      </div>

      {/* Legend */}
      {!loading && forecasts.length > 0 && (
        <p className="text-[10px] text-[var(--muted-foreground)] text-center pt-2">
          Shaded region = forecast zone. Confidence shown at 14-day horizon.
          Volatility = std. deviation of residuals from regression line.
        </p>
      )}
    </div>
  );
}
