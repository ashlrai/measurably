"use client";

import { useState, useMemo, useCallback } from "react";
import { jsPDF } from "jspdf";
import { UpgradeGate } from "@/components/upgrade-gate";
import { ToolBadge } from "@/components/tool-badge";
import {
  FileDown,
  Calendar,
  TrendingUp,
  TrendingDown,
  Minus,
  Copy,
  Check,
  Share2,
  Download,
  Sparkles,
  Zap,
  Target,
  BarChart3,
  MessageSquare,
  Coins,
} from "lucide-react";
import { useDashboardOverview, useAnalytics } from "@/hooks/use-dashboard-data";
import { useToast } from "@/hooks/use-toast";
import { FadeIn } from "@/components/ui/fade-in";
import { LoadingButton } from "@/components/ui/loading-button";
import {
  dailyMetrics as mockDailyMetrics,
  dimensionScores as mockDimensionScores,
  toolComparison as mockToolComparison,
  weeklyInsight as mockWeeklyInsight,
} from "@/lib/mock-data";
import type { DimensionScores } from "@/lib/mock-data";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type DateRange = "7" | "30" | "90" | "custom";

const dimensionMeta: {
  key: keyof DimensionScores;
  label: string;
  gradient: string;
  icon: typeof Target;
}[] = [
  { key: "specificity", label: "Specificity", gradient: "from-teal-500 to-teal-400", icon: Target },
  { key: "contextEngineering", label: "Context Engineering", gradient: "from-cyan-500 to-cyan-400", icon: Sparkles },
  { key: "taskDecomposition", label: "Task Decomposition", gradient: "from-emerald-500 to-emerald-400", icon: BarChart3 },
  { key: "iterationQuality", label: "Iteration Quality", gradient: "from-amber-500 to-amber-400", icon: Zap },
  { key: "tokenEfficiency", label: "Token Efficiency", gradient: "from-emerald-500 to-emerald-400", icon: Coins },
  { key: "outputSpecification", label: "Output Specification", gradient: "from-amber-500 to-amber-400", icon: MessageSquare },
];

// ---------------------------------------------------------------------------
// Helper: compute report data from hooks
// ---------------------------------------------------------------------------

function useReportData(days: number) {
  const { data: overview, isDemo: overviewDemo } = useDashboardOverview();
  const { data: analytics, isDemo: analyticsDemo } = useAnalytics();

  return useMemo(() => {
    const isDemo = overviewDemo || analyticsDemo;

    // Slice metrics to the selected range
    const allMetrics = analytics.dailyMetrics.length > 0 ? analytics.dailyMetrics : mockDailyMetrics;
    const metrics = allMetrics.slice(-days);

    // Overall AES
    const avgAES =
      metrics.length > 0
        ? Math.round(metrics.reduce((s, m) => s + m.avgPes, 0) / metrics.length)
        : 0;

    // Trend: compare first half vs second half
    const half = Math.floor(metrics.length / 2);
    const firstHalf = metrics.slice(0, half);
    const secondHalf = metrics.slice(half);
    const firstAvg =
      firstHalf.length > 0
        ? firstHalf.reduce((s, m) => s + m.avgPes, 0) / firstHalf.length
        : 0;
    const secondAvg =
      secondHalf.length > 0
        ? secondHalf.reduce((s, m) => s + m.avgPes, 0) / secondHalf.length
        : 0;
    const trendDelta = Math.round(secondAvg - firstAvg);

    // Dimension scores
    const dims: DimensionScores =
      overview.dimensionScores.specificity > 0
        ? overview.dimensionScores
        : mockDimensionScores;

    // Tool usage
    const toolData = analytics.toolComparison ?? mockToolComparison;
    const toolUsage = Object.entries(toolData).map(([tool, stats]) => ({
      tool: tool.charAt(0).toUpperCase() + tool.slice(1),
      prompts: stats.totalPrompts,
      avgScore: stats.avgPes,
    }));

    // Totals
    const totalPrompts = metrics.reduce((s, m) => s + m.promptCount, 0);
    const totalTokens = metrics.reduce((s, m) => s + m.tokenUsage, 0);

    // Insights
    const insight = overview.weeklyInsight ?? mockWeeklyInsight;
    const topInsights = [
      insight.summary,
      ...(insight.topPatterns ?? []).slice(0, 2),
    ].filter(Boolean);

    // Growth opportunities
    const opportunities = (insight.growthOpportunities ?? []).slice(0, 3);

    return {
      isDemo,
      avgAES,
      trendDelta,
      dims,
      toolUsage,
      totalPrompts,
      totalTokens,
      topInsights,
      opportunities,
      metrics,
    };
  }, [overview, analytics, days, overviewDemo, analyticsDemo]);
}

// ---------------------------------------------------------------------------
// Score color helper
// ---------------------------------------------------------------------------

function scoreColor(score: number): string {
  if (score >= 75) return "text-emerald-400";
  if (score >= 55) return "text-amber-400";
  return "text-red-400";
}

function scoreBg(score: number): string {
  if (score >= 75) return "bg-emerald-500/10 border-emerald-500/20";
  if (score >= 55) return "bg-amber-500/10 border-amber-500/20";
  return "bg-red-500/10 border-red-500/20";
}

// ---------------------------------------------------------------------------
// CSV generation
// ---------------------------------------------------------------------------

function generateCSV(
  reportData: ReturnType<typeof useReportData>,
  dims: DimensionScores,
  _days: number
) {
  const header =
    "date,prompts,avg_score,tokens,specificity,context_engineering,task_decomposition,iteration_quality,token_efficiency,output_specification";
  const rows = reportData.metrics.map((m) => {
    return `${m.date},${m.promptCount},${m.avgPes},${m.tokenUsage},${dims.specificity},${dims.contextEngineering},${dims.taskDecomposition},${dims.iterationQuality},${dims.tokenEfficiency},${dims.outputSpecification}`;
  });
  return [header, ...rows].join("\n");
}

// ---------------------------------------------------------------------------
// Clipboard text
// ---------------------------------------------------------------------------

function generateClipboardText(
  reportData: ReturnType<typeof useReportData>,
  days: number
) {
  const {
    avgAES,
    trendDelta,
    dims,
    toolUsage,
    totalPrompts,
    totalTokens,
    topInsights,
  } = reportData;
  const trendStr = trendDelta > 0 ? `+${trendDelta}` : `${trendDelta}`;

  const lines = [
    `AI Effectiveness Report - Last ${days} Days`,
    `Generated by Measurably`,
    ``,
    `Overall AES: ${avgAES}/100 (${trendStr} trend)`,
    `Total Prompts: ${totalPrompts.toLocaleString()}`,
    `Total Tokens: ${totalTokens.toLocaleString()}`,
    ``,
    `--- Dimension Scores ---`,
    `Specificity: ${dims.specificity}`,
    `Context Engineering: ${dims.contextEngineering}`,
    `Task Decomposition: ${dims.taskDecomposition}`,
    `Iteration Quality: ${dims.iterationQuality}`,
    `Token Efficiency: ${dims.tokenEfficiency}`,
    `Output Specification: ${dims.outputSpecification}`,
    ``,
    `--- Tool Usage ---`,
    ...toolUsage.map((t) => `${t.tool}: ${t.prompts} prompts, avg ${t.avgScore}`),
    ``,
    `--- Key Insights ---`,
    ...topInsights.map((ins, i) => `${i + 1}. ${ins}`),
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ExportPage() {
  const [range, setRange] = useState<DateRange>("30");
  const [copied, setCopied] = useState(false);
  const [shareStub, setShareStub] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [csvLoading, setCsvLoading] = useState(false);
  const { toast } = useToast();

  const days = range === "custom" ? 30 : parseInt(range, 10);
  const reportData = useReportData(days);
  const {
    isDemo,
    avgAES,
    trendDelta,
    dims,
    toolUsage,
    totalPrompts,
    totalTokens,
    topInsights,
    opportunities,
  } = reportData;

  const handleCopy = useCallback(async () => {
    try {
      const text = generateClipboardText(reportData, days);
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast({ title: "Copied to clipboard", type: "success" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Failed to copy", type: "error" });
    }
  }, [reportData, days, toast]);

  const handleCSV = useCallback(() => {
    setCsvLoading(true);
    try {
      const csv = generateCSV(reportData, dims, days);
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `measurably-report-${days}d.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "CSV downloaded", type: "success" });
    } catch {
      toast({ title: "CSV export failed", type: "error" });
    } finally {
      setCsvLoading(false);
    }
  }, [reportData, dims, days, toast]);

  const handlePDF = useCallback(() => {
    setPdfLoading(true);
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const margin = 20;
    let y = 20;

    // Header bar
    doc.setFillColor(13, 148, 136); // #0d9488
    doc.rect(0, 0, pageW, 14, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(11);
    doc.setFont("helvetica", "bold");
    doc.text("Measurably — AI Effectiveness Report", margin, 9);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text(
      new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
      pageW - margin,
      9,
      { align: "right" }
    );

    y = 26;

    // Overall AES
    doc.setTextColor(13, 148, 136);
    doc.setFontSize(28);
    doc.setFont("helvetica", "bold");
    doc.text(`${avgAES}`, margin, y);
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100);
    doc.text("/100  AES", margin + 20, y);
    const trendStr = trendDelta > 0 ? `+${trendDelta}` : `${trendDelta}`;
    doc.text(`Trend: ${trendStr}   |   ${totalPrompts.toLocaleString()} prompts   |   ${totalTokens >= 1000 ? `${(totalTokens / 1000).toFixed(1)}k` : totalTokens.toLocaleString()} tokens`, margin + 50, y);

    y += 12;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageW - margin, y);
    y += 8;

    // Dimension Scores
    doc.setTextColor(13, 148, 136);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Dimension Scores", margin, y);
    y += 8;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    dimensionMeta.forEach((dim) => {
      const score = dims[dim.key];
      doc.setTextColor(60, 60, 60);
      doc.text(dim.label, margin, y);
      doc.setTextColor(13, 148, 136);
      doc.text(`${score}`, margin + 70, y);

      // Mini bar
      doc.setFillColor(235, 235, 235);
      doc.roundedRect(margin + 80, y - 3, 80, 4, 2, 2, "F");
      doc.setFillColor(13, 148, 136);
      doc.roundedRect(margin + 80, y - 3, (score / 100) * 80, 4, 2, 2, "F");

      y += 8;
    });

    y += 4;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageW - margin, y);
    y += 8;

    // Tool Usage
    doc.setTextColor(13, 148, 136);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Tool Usage", margin, y);
    y += 8;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    toolUsage.forEach((tool) => {
      const pct = totalPrompts > 0 ? Math.round((tool.prompts / totalPrompts) * 100) : 0;
      doc.setTextColor(60, 60, 60);
      doc.text(tool.tool, margin, y);
      doc.text(`${tool.prompts} prompts (${pct}%)`, margin + 40, y);
      doc.setTextColor(13, 148, 136);
      doc.text(`avg ${tool.avgScore}`, margin + 100, y);
      y += 7;
    });

    y += 4;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageW - margin, y);
    y += 8;

    // Key Insights
    if (topInsights.length > 0) {
      doc.setTextColor(13, 148, 136);
      doc.setFontSize(12);
      doc.setFont("helvetica", "bold");
      doc.text("Key Insights", margin, y);
      y += 8;

      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(60, 60, 60);
      topInsights.forEach((insight, i) => {
        const lines = doc.splitTextToSize(`${i + 1}. ${insight}`, pageW - margin * 2);
        doc.text(lines, margin, y);
        y += lines.length * 5 + 2;
      });
    }

    // Footer
    y = doc.internal.pageSize.getHeight() - 10;
    doc.setFontSize(7);
    doc.setTextColor(160, 160, 160);
    doc.text("Generated by Measurably — measurably.dev", margin, y);
    doc.text(`Last ${days} days`, pageW - margin, y, { align: "right" });

    doc.save(`measurably-report-${days}d.pdf`);
    toast({ title: "PDF downloaded", type: "success" });
    setPdfLoading(false);
  }, [avgAES, trendDelta, totalPrompts, totalTokens, dims, toolUsage, topInsights, days, toast]);

  const handleShare = useCallback(async () => {
    const shareData = {
      title: "Measurably AI Effectiveness Report",
      text: `My AI Effectiveness Score: ${avgAES}/100. Track yours at measurably.dev`,
      url: "https://measurably.dev",
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(
          `${shareData.text}\n${shareData.url}`
        );
        setShareStub(true);
        toast({ title: "Share link copied", type: "success" });
        setTimeout(() => setShareStub(false), 2500);
      }
    } catch {
      // User cancelled or share failed — ignore
    }
  }, [avgAES, toast]);

  const TrendIcon =
    trendDelta > 0 ? TrendingUp : trendDelta < 0 ? TrendingDown : Minus;
  const trendColor =
    trendDelta > 0
      ? "text-emerald-400"
      : trendDelta < 0
      ? "text-red-400"
      : "text-[var(--muted-foreground)]";

  return (
    <UpgradeGate feature="export" featureLabel="Data Export">
    <FadeIn className="max-w-5xl mx-auto space-y-8 pb-20 lg:pb-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            <span className="text-gradient">AI Effectiveness Report</span>
          </h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Generate a performance-review-ready summary of your AI usage
          </p>
        </div>
        {isDemo && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <Sparkles className="h-3 w-3" />
            Demo Data
          </span>
        )}
      </div>

      {/* Date Range Picker */}
      <div className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-3">
        <Calendar className="h-4 w-4 text-[var(--primary)]" />
        <span className="text-sm font-medium text-[var(--foreground)]">
          Time Range
        </span>
        <div className="flex gap-2">
          {(
            [
              { value: "7", label: "7 Days" },
              { value: "30", label: "30 Days" },
              { value: "90", label: "90 Days" },
            ] as { value: DateRange; label: string }[]
          ).map((opt) => (
            <button
              key={opt.value}
              onClick={() => setRange(opt.value)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                range === opt.value
                  ? "bg-[var(--primary)] text-white shadow-md shadow-teal-500/20"
                  : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)]/80"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Report Preview Card */}
      <div className="gradient-border-card p-px">
        <div className="bg-[var(--card)] rounded-[calc(1rem-1px)] p-6 sm:p-8 space-y-8">
          {/* Report Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border)] pb-6">
            <div>
              <p className="text-xs uppercase tracking-widest text-[var(--muted-foreground)] mb-1">
                Measurably Report
              </p>
              <p className="text-base sm:text-lg font-semibold text-[var(--foreground)]">
                AI Effectiveness Summary &mdash; Last {days} Days
              </p>
            </div>
            <div className="text-left sm:text-right text-xs text-[var(--muted-foreground)]">
              <p>Generated {new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</p>
            </div>
          </div>

          {/* Overall AES Score - Hero Card */}
          <div className="flex flex-col sm:flex-row items-center gap-6 sm:gap-10">
            {/* Big score ring */}
            <div className="relative flex-shrink-0">
              <svg width="140" height="140" viewBox="0 0 140 140" className="transform -rotate-90">
                <circle
                  cx="70"
                  cy="70"
                  r="60"
                  fill="none"
                  stroke="rgba(255,255,255,0.04)"
                  strokeWidth="10"
                />
                <circle
                  cx="70"
                  cy="70"
                  r="60"
                  fill="none"
                  stroke="url(#aes-grad)"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={`${(avgAES / 100) * 377} 377`}
                  className="animate-score-fill"
                />
                <defs>
                  <linearGradient id="aes-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#0d9488" />
                    <stop offset="100%" stopColor="#10b981" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-4xl font-bold text-[var(--foreground)] animate-score-count">
                  {avgAES}
                </span>
                <span className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)]">
                  AES
                </span>
              </div>
            </div>

            {/* Summary stats */}
            <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div className="glass-card rounded-lg p-4 text-center">
                <p className="text-2xl font-bold text-[var(--foreground)]">
                  {totalPrompts.toLocaleString()}
                </p>
                <p className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-1">
                  Total Prompts
                </p>
              </div>
              <div className="glass-card rounded-lg p-4 text-center">
                <p className="text-2xl font-bold text-[var(--foreground)]">
                  {totalTokens >= 1000
                    ? `${(totalTokens / 1000).toFixed(1)}k`
                    : totalTokens.toLocaleString()}
                </p>
                <p className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-1">
                  Tokens Used
                </p>
              </div>
              <div className="glass-card rounded-lg p-4 text-center col-span-2 sm:col-span-1">
                <div className={`flex items-center justify-center gap-1.5 text-2xl font-bold ${trendColor}`}>
                  <TrendIcon className="h-5 w-5" />
                  {trendDelta > 0 ? "+" : ""}
                  {trendDelta}
                </div>
                <p className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-1">
                  Score Trend
                </p>
              </div>
            </div>
          </div>

          {/* Dimension Scores Grid */}
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <Target className="h-4 w-4 text-[var(--primary)]" />
              Dimension Breakdown
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {dimensionMeta.map((dim) => {
                const score = dims[dim.key];
                const Icon = dim.icon;
                return (
                  <div
                    key={dim.key}
                    className={`rounded-lg border p-4 transition-all duration-200 hover:scale-[1.02] ${scoreBg(score)}`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <Icon className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      <span className="text-xs text-[var(--muted-foreground)]">
                        {dim.label}
                      </span>
                    </div>
                    <div className="flex items-end gap-1.5">
                      <span className={`text-2xl font-bold ${scoreColor(score)}`}>
                        {score}
                      </span>
                      <span className="text-xs text-[var(--muted-foreground)] mb-0.5">
                        /100
                      </span>
                    </div>
                    {/* Mini bar */}
                    <div className="mt-2 h-1 rounded-full bg-[var(--secondary)] overflow-hidden">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${dim.gradient}`}
                        style={{ width: `${score}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tool Usage Breakdown */}
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <Zap className="h-4 w-4 text-[var(--primary)]" />
              Tool Usage
            </h3>
            <div className="space-y-3">
              {toolUsage.map((tool) => {
                const pct =
                  totalPrompts > 0
                    ? Math.round((tool.prompts / totalPrompts) * 100)
                    : 0;
                return (
                  <div
                    key={tool.tool}
                    className="glass-card rounded-lg p-4 flex items-center gap-4"
                  >
                    <ToolBadge tool={tool.tool.toLowerCase()} />
                    <div className="flex-1">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-sm text-[var(--foreground)]">
                          {tool.prompts} prompts
                        </span>
                        <span className="text-xs text-[var(--muted-foreground)]">
                          {pct}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[var(--primary)] to-[var(--primary-light)] transition-all duration-700"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <div className="text-right">
                      <span className={`text-lg font-bold ${scoreColor(tool.avgScore)}`}>
                        {tool.avgScore}
                      </span>
                      <p className="text-[10px] text-[var(--muted-foreground)]">
                        avg
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top Insights */}
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--primary)]" />
              Key Insights
            </h3>
            <div className="space-y-2">
              {topInsights.map((insight, i) => (
                <div
                  key={i}
                  className="glass-card rounded-lg px-4 py-3 flex items-start gap-3"
                >
                  <span className="flex-shrink-0 w-5 h-5 rounded-full bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center text-[10px] font-bold mt-0.5">
                    {i + 1}
                  </span>
                  <p className="text-sm text-[var(--foreground)] leading-relaxed">
                    {insight}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Growth Opportunities */}
          {opportunities.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                Growth Opportunities
              </h3>
              <div className="grid sm:grid-cols-3 gap-3">
                {opportunities.map((opp, i) => (
                  <div
                    key={i}
                    className="glass-card rounded-lg p-4 border-l-2 border-[var(--primary)]"
                  >
                    <p className="text-xs font-semibold text-[var(--primary)] mb-1">
                      {opp.area}
                    </p>
                    <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                      {opp.tip}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5">
                      <div className="h-1 flex-1 rounded-full bg-[var(--secondary)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--primary)]"
                          style={{ width: `${opp.percentile}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-[var(--muted-foreground)]">
                        {opp.percentile}th %ile
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="pt-4 border-t border-[var(--border)] flex items-center justify-between">
            <p className="text-[10px] text-[var(--muted-foreground)]">
              Measurably &mdash; AI Effectiveness Tracking &mdash;{" "}
              {new Date().getFullYear()}
            </p>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              measurably.app
            </p>
          </div>
        </div>
      </div>

      {/* Export Actions */}
      <div className="glass-card rounded-xl p-6">
        <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4">
          Export Options
        </h3>
        <div className="flex flex-wrap gap-3">
          <LoadingButton
            loading={pdfLoading}
            onClick={handlePDF}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] transition-all duration-200 shadow-md shadow-teal-500/20 hover:shadow-lg hover:shadow-teal-500/30"
          >
            <Download className="h-4 w-4" />
            Download PDF
          </LoadingButton>
          <LoadingButton
            loading={csvLoading}
            onClick={handleCSV}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--secondary)]/80 transition-all duration-200 border border-[var(--border)]"
          >
            <FileDown className="h-4 w-4" />
            Download CSV
          </LoadingButton>
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--secondary)]/80 transition-all duration-200 border border-[var(--border)]"
          >
            {copied ? (
              <Check className="h-4 w-4 text-emerald-400" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
            {copied ? "Copied!" : "Copy to Clipboard"}
          </button>
          <button
            onClick={handleShare}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-gradient-to-r from-[var(--primary)] to-cyan-500 text-white hover:opacity-90 transition-all duration-200 shadow-md shadow-cyan-500/20"
          >
            <Share2 className="h-4 w-4" />
            {shareStub ? "Link Copied!" : "Share Report"}
          </button>
        </div>
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">
          Export your AI effectiveness data in PDF, CSV, or clipboard format.
        </p>
      </div>
    </FadeIn>
    </UpgradeGate>
  );
}
