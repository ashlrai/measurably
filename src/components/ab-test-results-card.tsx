"use client";

/**
 * ABTestResultsCard
 *
 * Displays the output of POST /api/analytics/ab-test-framework in a clean card.
 * Shows:
 *  - Both variant overall scores + sample sizes
 *  - Score delta between A and B
 *  - 95% confidence interval
 *  - Significance badge (p < 0.05)
 *  - Cohen's d effect size with magnitude label
 *  - Per-dimension delta table with significance flags
 *  - Recommendation string
 *  - Power warning when sample size is insufficient
 */

import React from "react";
import type { ABTestResult } from "@/lib/analytics/ab-test-engine";
import { DIMENSION_LABELS } from "@/lib/analytics/ab-test-engine";

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function Badge({
  children,
  variant,
}: {
  children: React.ReactNode;
  variant: "success" | "warning" | "neutral" | "danger";
}) {
  const colors: Record<typeof variant, string> = {
    success: "bg-green-100 text-green-800 border-green-200",
    warning: "bg-amber-100 text-amber-800 border-amber-200",
    neutral: "bg-gray-100 text-gray-700 border-gray-200",
    danger: "bg-red-100 text-red-800 border-red-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${colors[variant]}`}
    >
      {children}
    </span>
  );
}

function ScoreBox({
  label,
  score,
  n,
  isWinner,
}: {
  label: string;
  score: number;
  n: number;
  isWinner: boolean;
}) {
  return (
    <div
      className={`flex flex-col items-center rounded-xl border-2 p-4 transition-colors ${
        isWinner
          ? "border-green-400 bg-green-50"
          : "border-gray-200 bg-gray-50"
      }`}
    >
      <span className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">
        Variant {label}
        {isWinner && (
          <span className="ml-1 text-green-600"> Winner</span>
        )}
      </span>
      <span className="text-3xl font-bold text-gray-900">{score.toFixed(1)}</span>
      <span className="text-xs text-gray-400 mt-1">n = {n}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dimension delta row
// ---------------------------------------------------------------------------

function DimensionDeltaRow({
  label,
  meanA,
  meanB,
  delta,
  isSignificant,
  pValue,
}: {
  label: string;
  meanA: number;
  meanB: number;
  delta: number;
  isSignificant: boolean;
  pValue: number | null;
}) {
  const positive = delta > 0;
  const neutral = delta === 0;

  return (
    <tr className="border-b border-gray-100 last:border-0">
      <td className="py-2 pr-3 text-sm text-gray-700 font-medium">{label}</td>
      <td className="py-2 px-3 text-sm text-right text-gray-600 tabular-nums">
        {meanA.toFixed(1)}
      </td>
      <td className="py-2 px-3 text-sm text-right text-gray-600 tabular-nums">
        {meanB.toFixed(1)}
      </td>
      <td className="py-2 pl-3 text-sm text-right tabular-nums">
        <span
          className={
            neutral
              ? "text-gray-400"
              : positive
              ? "text-green-700 font-semibold"
              : "text-red-600 font-semibold"
          }
        >
          {delta > 0 ? "+" : ""}
          {delta.toFixed(1)}
        </span>
      </td>
      <td className="py-2 pl-3 text-xs text-right">
        {isSignificant ? (
          <Badge variant="success">p={pValue?.toFixed(3) ?? "—"}</Badge>
        ) : pValue !== null ? (
          <span className="text-gray-400">p={pValue.toFixed(3)}</span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Main card
// ---------------------------------------------------------------------------

export interface ABTestResultsCardProps {
  result: ABTestResult;
  experimentId?: string;
  hypothesis?: string | null;
  className?: string;
}

export function ABTestResultsCard({
  result,
  experimentId,
  hypothesis,
  className = "",
}: ABTestResultsCardProps) {
  const {
    variantA,
    variantB,
    scoreDelta,
    confidenceInterval,
    pValue,
    isSignificant,
    cohensD,
    effectSizeLabel,
    dimensionDeltas,
    recommendation,
    winner,
    isPowered,
    powerWarning,
  } = result;

  const significanceBadge = isSignificant ? (
    <Badge variant="success">Significant (p &lt; 0.05)</Badge>
  ) : (
    <Badge variant="neutral">Not Significant</Badge>
  );

  const effectBadge = cohensD !== null ? (
    <Badge
      variant={
        effectSizeLabel === "large"
          ? "success"
          : effectSizeLabel === "medium"
          ? "warning"
          : "neutral"
      }
    >
      {effectSizeLabel} effect (d={Math.abs(cohensD).toFixed(2)})
    </Badge>
  ) : null;

  return (
    <div
      className={`rounded-2xl border border-gray-200 bg-white shadow-sm ${className}`}
    >
      {/* Header */}
      <div className="border-b border-gray-100 px-6 py-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-base font-semibold text-gray-900">
              A/B Test Results
              {experimentId && (
                <span className="ml-2 text-xs font-normal text-gray-400 font-mono">
                  {experimentId}
                </span>
              )}
            </h3>
            {hypothesis && (
              <p className="mt-0.5 text-sm text-gray-500 italic">{hypothesis}</p>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {significanceBadge}
            {effectBadge}
          </div>
        </div>
      </div>

      <div className="px-6 py-5 space-y-6">
        {/* Power warning */}
        {!isPowered && powerWarning && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
            <span className="font-semibold">Underpowered:</span> {powerWarning}
          </div>
        )}

        {/* Score boxes */}
        <div className="grid grid-cols-2 gap-4">
          <ScoreBox
            label={variantA.label}
            score={variantA.meanScore}
            n={variantA.n}
            isWinner={winner === "a" && isSignificant}
          />
          <ScoreBox
            label={variantB.label}
            score={variantB.meanScore}
            n={variantB.n}
            isWinner={winner === "b" && isSignificant}
          />
        </div>

        {/* Delta + CI row */}
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-lg bg-gray-50 border border-gray-100 p-3">
            <div className="text-xs text-gray-500 mb-1">Score Delta</div>
            <div
              className={`text-xl font-bold ${
                scoreDelta > 0
                  ? "text-green-700"
                  : scoreDelta < 0
                  ? "text-red-600"
                  : "text-gray-500"
              }`}
            >
              {scoreDelta > 0 ? "+" : ""}
              {scoreDelta.toFixed(1)}
            </div>
            <div className="text-xs text-gray-400">B minus A</div>
          </div>

          <div className="rounded-lg bg-gray-50 border border-gray-100 p-3">
            <div className="text-xs text-gray-500 mb-1">95% CI</div>
            <div className="text-sm font-mono font-semibold text-gray-800">
              [{confidenceInterval.lower.toFixed(1)},{" "}
              {confidenceInterval.upper.toFixed(1)}]
            </div>
            <div className="text-xs text-gray-400">on delta</div>
          </div>

          <div className="rounded-lg bg-gray-50 border border-gray-100 p-3">
            <div className="text-xs text-gray-500 mb-1">p-value</div>
            <div className="text-sm font-mono font-semibold text-gray-800">
              {pValue !== null ? pValue.toFixed(4) : "n/a"}
            </div>
            <div className="text-xs text-gray-400">two-tailed</div>
          </div>
        </div>

        {/* Dimension delta table */}
        <div>
          <h4 className="text-sm font-semibold text-gray-700 mb-2">
            Per-Dimension Breakdown
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="pb-2 pr-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                    Dimension
                  </th>
                  <th className="pb-2 px-3 text-xs font-semibold text-gray-500 uppercase tracking-wide text-right">
                    A
                  </th>
                  <th className="pb-2 px-3 text-xs font-semibold text-gray-500 uppercase tracking-wide text-right">
                    B
                  </th>
                  <th className="pb-2 pl-3 text-xs font-semibold text-gray-500 uppercase tracking-wide text-right">
                    Delta
                  </th>
                  <th className="pb-2 pl-3 text-xs font-semibold text-gray-500 uppercase tracking-wide text-right">
                    Sig.
                  </th>
                </tr>
              </thead>
              <tbody>
                {dimensionDeltas.map((d) => (
                  <DimensionDeltaRow
                    key={d.dimension}
                    label={DIMENSION_LABELS[d.dimension]}
                    meanA={d.meanA}
                    meanB={d.meanB}
                    delta={d.delta}
                    isSignificant={d.isSignificant}
                    pValue={d.pValue}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recommendation */}
        <div className="rounded-lg bg-blue-50 border border-blue-100 px-4 py-3">
          <div className="flex items-start gap-2">
            <div className="mt-0.5 text-blue-500 shrink-0">
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
            <p className="text-sm text-blue-900">{recommendation}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ABTestResultsCard;
