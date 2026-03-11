"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  Users,
  TrendingUp,
  TrendingDown,
  Award,
  Grid3X3,
  Crown,
  Zap,
  Target,
  BarChart3,
  Flame,
  Star,
  ArrowUp,
  ArrowDown,
  Minus,
  Mail,
  UserPlus,
  ChevronRight,
  Lightbulb,
  ArrowUpDown,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useSubscriptionTier } from "@/hooks/use-subscription-tier";
import { hasAccess } from "@/lib/stripe/gates";
import { createBrowserClient } from "@/lib/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import ScoreBadge from "@/components/ui/score-badge";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TeamMember {
  id: string;
  email: string;
  displayName: string;
  avgAES: number;
  promptsThisWeek: number;
  bestDimension: string;
  trend: "up" | "down" | "flat";
  dimensions: Record<string, number>;
}

interface TeamData {
  teamName: string;
  memberCount: number;
  teamAvgAES: number;
  totalPromptsThisWeek: number;
  trendDelta: number; // this week vs last week AES change
  members: TeamMember[];
  dailyTrend: { date: string; teamAvg: number; userAvg: number }[];
  weakestDimension: { key: string; label: string; avg: number };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "outlook.com",
  "yahoo.com",
  "hotmail.com",
  "icloud.com",
  "protonmail.com",
  "protonmail.ch",
  "pm.me",
  "live.com",
  "aol.com",
  "mail.com",
  "zoho.com",
]);

const DIMENSION_CONFIG = [
  { key: "specificity", label: "Specificity", icon: Target },
  { key: "contextEngineering", label: "Context", icon: Zap },
  { key: "taskDecomposition", label: "Decomposition", icon: BarChart3 },
  { key: "iterationQuality", label: "Iteration", icon: TrendingUp },
  { key: "tokenEfficiency", label: "Efficiency", icon: Flame },
  { key: "outputSpecification", label: "Output Spec", icon: Star },
];

const DIMENSION_LABELS: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

type SortKey = "name" | "avgAES" | "promptsThisWeek" | "bestDimension" | "trend";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getDomain(email: string): string {
  return email.split("@")[1]?.toLowerCase() ?? "";
}

function domainToTeamName(domain: string): string {
  const name = domain.split(".")[0];
  return name.charAt(0).toUpperCase() + name.slice(1) + " Team";
}

function scoreColor(score: number): string {
  if (score >= 80) return "text-emerald-400";
  if (score >= 60) return "text-green-400";
  if (score >= 40) return "text-yellow-400";
  if (score >= 20) return "text-orange-400";
  return "text-red-400";
}

function scoreBg(score: number): string {
  if (score >= 80) return "bg-emerald-500/20";
  if (score >= 60) return "bg-green-500/20";
  if (score >= 40) return "bg-yellow-500/20";
  if (score >= 20) return "bg-orange-500/20";
  return "bg-red-500/20";
}

function heatmapColor(score: number): string {
  if (score >= 80) return "bg-emerald-500/30 text-emerald-300";
  if (score >= 70) return "bg-emerald-500/15 text-emerald-400";
  if (score >= 60) return "bg-green-500/15 text-green-400";
  if (score >= 50) return "bg-yellow-500/15 text-yellow-400";
  if (score >= 40) return "bg-orange-500/15 text-orange-400";
  return "bg-red-500/20 text-red-400";
}

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split("T")[0];
}

function getWeekStart(weeksAgo: number = 0): string {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Monday
  d.setDate(diff - weeksAgo * 7);
  return d.toISOString().split("T")[0];
}

function bestDimensionLabel(dims: Record<string, number>): string {
  let best = "";
  let bestScore = -1;
  for (const [key, val] of Object.entries(dims)) {
    if (val > bestScore) {
      bestScore = val;
      best = key;
    }
  }
  return DIMENSION_LABELS[best] ?? best;
}

function memberTrend(
  thisWeekAvg: number,
  lastWeekAvg: number
): "up" | "down" | "flat" {
  const delta = thisWeekAvg - lastWeekAvg;
  if (delta > 2) return "up";
  if (delta < -2) return "down";
  return "flat";
}

// Training tips per dimension
const TRAINING_TIPS: Record<string, string> = {
  specificity:
    "Encourage team members to include exact requirements, constraints, and expected output format in every prompt. Run a 15-minute workshop on the SMART framework applied to AI prompting.",
  contextEngineering:
    "Schedule a team session on context window management. Practice prefacing prompts with relevant background, codebase context, and domain-specific terminology.",
  taskDecomposition:
    "Train the team to break complex requests into numbered sub-tasks. Use chain-of-thought prompting for multi-step problems instead of single monolithic prompts.",
  iterationQuality:
    "Introduce a team practice of reviewing and refining AI outputs before accepting them. Encourage follow-up prompts that reference specific parts of previous responses.",
  tokenEfficiency:
    "Help the team write concise prompts that maximize information density. Remove filler words and redundant instructions. Focus on signal-to-noise ratio.",
  outputSpecification:
    "Create team templates that include explicit output format requirements (JSON, markdown, bullet points). Specify length, tone, and structure expectations upfront.",
};

// ---------------------------------------------------------------------------
// Data fetching hook
// ---------------------------------------------------------------------------

function useTeamData() {
  const { user } = useAuth();
  const [data, setData] = useState<TeamData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPersonalEmail, setIsPersonalEmail] = useState(false);

  useEffect(() => {
    if (!user?.email) {
      setLoading(false);
      return;
    }

    const domain = getDomain(user.email);
    if (PERSONAL_DOMAINS.has(domain)) {
      setIsPersonalEmail(true);
      setLoading(false);
      return;
    }

    async function fetchTeamData() {
      try {
        const supabase = createBrowserClient();
        const domain = getDomain(user!.email!);
        const thisWeekStart = getWeekStart(0);
        const lastWeekStart = getWeekStart(1);
        const thirtyDaysAgo = daysAgoISO(30);

        // 1. Get all users with the same email domain
        // Escape SQL LIKE wildcards in the domain to prevent injection
        const escapedDomain = domain.replace(/%/g, "\\%").replace(/_/g, "\\_");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: allUsers, error: usersError } = await (supabase.from("users") as any)
          .select("id, email, display_name")
          .like("email", `%@${escapedDomain}`);

        if (usersError) throw usersError;
        if (!allUsers || allUsers.length === 0) {
          setError("No team members found.");
          setLoading(false);
          return;
        }

        const teamUserIds = allUsers.map((u: Record<string, unknown>) => u.id as string);

        // 2. Get daily_metrics for all team members (last 30 days)
        const { data: metricsData, error: metricsError } = await supabase
          .from("daily_metrics")
          .select("*")
          .in("user_id", teamUserIds)
          .gte("date", thirtyDaysAgo)
          .order("date", { ascending: true });

        if (metricsError) throw metricsError;

        const metrics = (metricsData ?? []) as Array<{
          user_id: string;
          date: string;
          avg_pes: number;
          total_prompts: number;
          dimension_averages: Record<string, number>;
        }>;

        // 3. Build per-member stats
        const members: TeamMember[] = allUsers.map((u: Record<string, unknown>) => {
          const userId = u.id as string;
          const email = u.email as string;
          const displayName = (u.display_name as string) || email.split("@")[0];

          const userMetrics = metrics.filter((m) => m.user_id === userId);

          // This week's prompts
          const thisWeekMetrics = userMetrics.filter((m) => m.date >= thisWeekStart);
          const promptsThisWeek = thisWeekMetrics.reduce(
            (sum, m) => sum + (m.total_prompts || 0),
            0
          );

          // Average AES (all time from last 30 days)
          const aesValues = userMetrics.map((m) => m.avg_pes).filter((v) => v > 0);
          const avgAES = aesValues.length > 0
            ? Math.round(aesValues.reduce((a, b) => a + b, 0) / aesValues.length)
            : 0;

          // Dimension averages
          const dimSums: Record<string, number[]> = {};
          for (const m of userMetrics) {
            if (m.dimension_averages) {
              for (const [key, val] of Object.entries(m.dimension_averages)) {
                if (!dimSums[key]) dimSums[key] = [];
                dimSums[key].push(val as number);
              }
            }
          }
          const dimensions: Record<string, number> = {};
          for (const [key, vals] of Object.entries(dimSums)) {
            dimensions[key] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
          }

          // Trend: this week avg vs last week avg
          const lastWeekMetrics = userMetrics.filter(
            (m) => m.date >= lastWeekStart && m.date < thisWeekStart
          );
          const thisWeekAES =
            thisWeekMetrics.length > 0
              ? thisWeekMetrics.reduce((s, m) => s + m.avg_pes, 0) / thisWeekMetrics.length
              : avgAES;
          const lastWeekAES =
            lastWeekMetrics.length > 0
              ? lastWeekMetrics.reduce((s, m) => s + m.avg_pes, 0) / lastWeekMetrics.length
              : thisWeekAES;

          return {
            id: userId,
            email,
            displayName,
            avgAES,
            promptsThisWeek,
            bestDimension: bestDimensionLabel(dimensions),
            trend: memberTrend(thisWeekAES, lastWeekAES),
            dimensions,
          };
        });

        // 4. Team-level aggregates
        const teamAvgAES =
          members.length > 0
            ? Math.round(
                members.reduce((s, m) => s + m.avgAES, 0) / members.length
              )
            : 0;
        const totalPromptsThisWeek = members.reduce(
          (s, m) => s + m.promptsThisWeek,
          0
        );

        // Team trend (this week vs last week)
        const thisWeekTeamMetrics = metrics.filter((m) => m.date >= thisWeekStart);
        const lastWeekTeamMetrics = metrics.filter(
          (m) => m.date >= lastWeekStart && m.date < thisWeekStart
        );
        const thisWeekTeamAvg =
          thisWeekTeamMetrics.length > 0
            ? thisWeekTeamMetrics.reduce((s, m) => s + m.avg_pes, 0) /
              thisWeekTeamMetrics.length
            : teamAvgAES;
        const lastWeekTeamAvg =
          lastWeekTeamMetrics.length > 0
            ? lastWeekTeamMetrics.reduce((s, m) => s + m.avg_pes, 0) /
              lastWeekTeamMetrics.length
            : thisWeekTeamAvg;
        const trendDelta = Math.round(thisWeekTeamAvg - lastWeekTeamAvg);

        // 5. Daily trend for chart (last 30 days)
        const dateSet = new Set(metrics.map((m) => m.date));
        const sortedDates = Array.from(dateSet).sort();
        const dailyTrend = sortedDates.map((date) => {
          const dayMetrics = metrics.filter((m) => m.date === date);
          const teamAvg = Math.round(
            dayMetrics.reduce((s, m) => s + m.avg_pes, 0) / dayMetrics.length
          );
          const userDayMetrics = dayMetrics.filter((m) => m.user_id === user!.id);
          const userAvg =
            userDayMetrics.length > 0
              ? Math.round(
                  userDayMetrics.reduce((s, m) => s + m.avg_pes, 0) /
                    userDayMetrics.length
                )
              : teamAvg;
          return { date, teamAvg, userAvg };
        });

        // 6. Weakest team dimension
        const teamDimSums: Record<string, number[]> = {};
        for (const m of members) {
          for (const [key, val] of Object.entries(m.dimensions)) {
            if (!teamDimSums[key]) teamDimSums[key] = [];
            teamDimSums[key].push(val);
          }
        }
        let weakestKey = "specificity";
        let weakestAvg = 100;
        for (const [key, vals] of Object.entries(teamDimSums)) {
          const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
          if (avg < weakestAvg) {
            weakestAvg = avg;
            weakestKey = key;
          }
        }

        setData({
          teamName: domainToTeamName(domain),
          memberCount: members.length,
          teamAvgAES,
          totalPromptsThisWeek,
          trendDelta,
          members,
          dailyTrend,
          weakestDimension: {
            key: weakestKey,
            label: DIMENSION_LABELS[weakestKey] ?? weakestKey,
            avg: Math.round(weakestAvg),
          },
        });
      } catch (err) {
        console.error("Team data fetch error:", err);
        setError("Failed to load team data. Please try again.");
      } finally {
        setLoading(false);
      }
    }

    fetchTeamData();
  }, [user]);

  return { data, loading, error, isPersonalEmail };
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
      {children}
    </p>
  );
}

function TrendIcon({ trend }: { trend: "up" | "down" | "flat" }) {
  if (trend === "up")
    return <ArrowUp className="h-3.5 w-3.5 text-emerald-400" />;
  if (trend === "down")
    return <ArrowDown className="h-3.5 w-3.5 text-red-400" />;
  return <Minus className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />;
}

// Mini sparkline chart (SVG)
function TeamTrendChart({
  data,
}: {
  data: { date: string; teamAvg: number; userAvg: number }[];
}) {
  if (data.length < 2) {
    return (
      <div className="h-[200px] flex items-center justify-center text-sm text-[var(--muted-foreground)]">
        Not enough data for trend chart yet.
      </div>
    );
  }

  const width = 600;
  const height = 200;
  const padding = { top: 20, right: 20, bottom: 30, left: 40 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const allValues = [...data.map((d) => d.teamAvg), ...data.map((d) => d.userAvg)];
  const minVal = Math.max(0, Math.min(...allValues) - 5);
  const maxVal = Math.min(100, Math.max(...allValues) + 5);
  const range = maxVal - minVal || 1;

  function toX(i: number) {
    return padding.left + (i / (data.length - 1)) * chartW;
  }
  function toY(val: number) {
    return padding.top + chartH - ((val - minVal) / range) * chartH;
  }

  const teamPath = data
    .map((d, i) => `${i === 0 ? "M" : "L"} ${toX(i)} ${toY(d.teamAvg)}`)
    .join(" ");
  const userPath = data
    .map((d, i) => `${i === 0 ? "M" : "L"} ${toX(i)} ${toY(d.userAvg)}`)
    .join(" ");

  // Grid lines
  const gridLines = 4;
  const gridVals = Array.from({ length: gridLines + 1 }, (_, i) =>
    Math.round(minVal + (range / gridLines) * i)
  );

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
      {/* Grid */}
      {gridVals.map((val) => (
        <g key={val}>
          <line
            x1={padding.left}
            y1={toY(val)}
            x2={width - padding.right}
            y2={toY(val)}
            stroke="var(--border)"
            strokeWidth="0.5"
            strokeDasharray="4 4"
          />
          <text
            x={padding.left - 8}
            y={toY(val) + 4}
            textAnchor="end"
            className="fill-[var(--muted-foreground)]"
            fontSize="10"
          >
            {val}
          </text>
        </g>
      ))}

      {/* Team avg line */}
      <path
        d={teamPath}
        fill="none"
        stroke="#0d9488"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* User line */}
      <path
        d={userPath}
        fill="none"
        stroke="#06b6d4"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="6 3"
      />

      {/* X-axis labels (first, middle, last) */}
      {[0, Math.floor(data.length / 2), data.length - 1].map((i) => (
        <text
          key={i}
          x={toX(i)}
          y={height - 5}
          textAnchor="middle"
          className="fill-[var(--muted-foreground)]"
          fontSize="10"
        >
          {data[i].date.slice(5)}
        </text>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Main page component
// ---------------------------------------------------------------------------

export default function TeamDashboardPage() {
  const { tier, loading: tierLoading } = useSubscriptionTier();
  const { data, loading, error, isPersonalEmail } = useTeamData();
  const [sortKey, setSortKey] = useState<SortKey>("avgAES");
  const [sortAsc, setSortAsc] = useState(false);

  const handleSort = useCallback(
    (key: SortKey) => {
      if (sortKey === key) {
        setSortAsc((prev) => !prev);
      } else {
        setSortKey(key);
        setSortAsc(false);
      }
    },
    [sortKey]
  );

  const sortedMembers = useMemo(() => {
    if (!data) return [];
    const members = [...data.members];
    members.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = a.displayName.localeCompare(b.displayName);
          break;
        case "avgAES":
          cmp = a.avgAES - b.avgAES;
          break;
        case "promptsThisWeek":
          cmp = a.promptsThisWeek - b.promptsThisWeek;
          break;
        case "bestDimension":
          cmp = a.bestDimension.localeCompare(b.bestDimension);
          break;
        case "trend": {
          const order = { up: 2, flat: 1, down: 0 };
          cmp = order[a.trend] - order[b.trend];
          break;
        }
      }
      return sortAsc ? cmp : -cmp;
    });
    return members;
  }, [data, sortKey, sortAsc]);

  // Loading state
  if (tierLoading || loading) {
    return (
      <div className="space-y-8 pb-20 lg:pb-0">
        <div className="animate-fade-in">
          <SectionLabel>Team</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Team Dashboard
          </h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Loading team data...
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="glass-card rounded-xl p-6">
              <Skeleton className="h-10 w-10 rounded-full mb-3" />
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-3 w-28 mt-2" />
            </div>
          ))}
        </div>
        <div className="glass-card rounded-xl p-6">
          <Skeleton className="h-4 w-48 mb-4" />
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full mb-2" />
          ))}
        </div>
      </div>
    );
  }

  // Tier gate
  if (!hasAccess(tier, "team_dashboard")) {
    return (
      <div className="space-y-8 pb-20 lg:pb-0">
        <div className="animate-fade-in">
          <SectionLabel>Team</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Team Dashboard
          </h1>
        </div>
        <div className="glass-card gradient-border-card rounded-xl p-8 text-center animate-fade-in delay-100">
          <div className="h-14 w-14 rounded-full bg-amber-500/15 flex items-center justify-center mx-auto mb-4">
            <Crown className="h-7 w-7 text-amber-400" />
          </div>
          <h2 className="text-lg font-bold text-[var(--foreground)] mb-2">
            Upgrade to Team Plan
          </h2>
          <p className="text-sm text-[var(--muted-foreground)] max-w-md mx-auto mb-6">
            Team Dashboard is available on the Team plan. Get aggregate team
            analytics, dimension heatmaps, and training recommendations.
          </p>
          <Link
            href="/dashboard/settings"
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-sm font-semibold hover:brightness-110 transition-all"
          >
            <Zap className="h-4 w-4" />
            View Plans
          </Link>
        </div>
      </div>
    );
  }

  // Personal email gate
  if (isPersonalEmail) {
    return (
      <div className="space-y-8 pb-20 lg:pb-0">
        <div className="animate-fade-in">
          <SectionLabel>Team</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Team Dashboard
          </h1>
        </div>
        <div className="glass-card gradient-border-card rounded-xl p-8 text-center animate-fade-in delay-100">
          <div className="h-14 w-14 rounded-full bg-sky-500/15 flex items-center justify-center mx-auto mb-4">
            <Mail className="h-7 w-7 text-sky-400" />
          </div>
          <h2 className="text-lg font-bold text-[var(--foreground)] mb-2">
            Team features require a work email address
          </h2>
          <p className="text-sm text-[var(--muted-foreground)] max-w-md mx-auto mb-4">
            Sign up with your company email (e.g., you@company.com) to
            automatically join your team. Personal email domains like Gmail,
            Outlook, and Yahoo are not supported for team features.
          </p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Update your email in{" "}
            <Link
              href="/dashboard/settings"
              className="text-[var(--primary)] hover:underline"
            >
              Settings
            </Link>{" "}
            to get started.
          </p>
        </div>
      </div>
    );
  }

  // Error state
  if (error || !data) {
    return (
      <div className="space-y-8 pb-20 lg:pb-0">
        <div className="animate-fade-in">
          <SectionLabel>Team</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Team Dashboard
          </h1>
        </div>
        <div className="glass-card rounded-xl p-8 text-center animate-fade-in delay-100">
          <p className="text-sm text-[var(--muted-foreground)]">
            {error ?? "Unable to load team data."}
          </p>
        </div>
      </div>
    );
  }

  // Only 1 member
  const onlyOneMember = data.memberCount <= 1;

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="flex items-start justify-between flex-wrap gap-3 animate-fade-in">
        <div>
          <SectionLabel>Team</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            {data.teamName}
          </h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            {data.memberCount} member{data.memberCount !== 1 ? "s" : ""} &middot;
            Aggregate team performance
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-teal-500/10 text-sm font-medium text-teal-400 ring-1 ring-teal-500/20">
            <Users className="h-4 w-4" />
            {data.memberCount}
          </div>
        </div>
      </div>

      {/* Invite prompt for solo users */}
      {onlyOneMember && (
        <div className="glass-card gradient-border-card rounded-xl p-5 border border-sky-500/20 animate-fade-in delay-100">
          <div className="flex items-center gap-4">
            <div className="h-10 w-10 rounded-full bg-sky-500/15 flex items-center justify-center flex-shrink-0">
              <UserPlus className="h-5 w-5 text-sky-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-[var(--foreground)]">
                Invite your teammates
              </p>
              <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                Team analytics work best with multiple members. Have teammates
                sign up with their company email to automatically join your team.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Team Overview Cards */}
      <div>
        <SectionLabel>Overview</SectionLabel>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Team Avg AES */}
          <div className="gradient-border-card glass-card rounded-xl p-6 animate-fade-in delay-100 glow-effect">
            <div className="flex items-start justify-between mb-3">
              <div className="h-10 w-10 rounded-full bg-teal-500/15 shadow-[0_0_20px_rgba(13,148,136,0.15)] flex items-center justify-center">
                <Award className="h-5 w-5 text-teal-400" />
              </div>
              {data.trendDelta !== 0 && (
                <div
                  className={`flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${
                    data.trendDelta > 0
                      ? "text-emerald-400 bg-emerald-500/10"
                      : "text-red-400 bg-red-500/10"
                  }`}
                >
                  {data.trendDelta > 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" />
                  )}
                  {data.trendDelta > 0 ? "+" : ""}
                  {data.trendDelta}
                </div>
              )}
            </div>
            <p className="text-2xl font-bold text-[var(--foreground)]">
              <ScoreBadge score={data.teamAvgAES} size="lg" />
            </p>
            <p className="text-xs text-[var(--muted-foreground)] mt-1">
              Team Average AES
            </p>
          </div>

          {/* Member Count */}
          <div className="gradient-border-card glass-card rounded-xl p-6 animate-fade-in delay-200 glow-effect">
            <div className="flex items-start justify-between mb-3">
              <div className="h-10 w-10 rounded-full bg-sky-500/15 shadow-[0_0_20px_rgba(56,189,248,0.15)] flex items-center justify-center">
                <Users className="h-5 w-5 text-sky-400" />
              </div>
            </div>
            <p className="text-2xl font-bold text-[var(--foreground)]">
              {data.memberCount}
            </p>
            <p className="text-xs text-[var(--muted-foreground)] mt-1">
              Team Members
            </p>
          </div>

          {/* Prompts This Week */}
          <div className="gradient-border-card glass-card rounded-xl p-6 animate-fade-in delay-300 glow-effect">
            <div className="flex items-start justify-between mb-3">
              <div className="h-10 w-10 rounded-full bg-emerald-500/15 shadow-[0_0_20px_rgba(16,185,129,0.15)] flex items-center justify-center">
                <Zap className="h-5 w-5 text-emerald-400" />
              </div>
            </div>
            <p className="text-2xl font-bold text-[var(--foreground)]">
              {data.totalPromptsThisWeek.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--muted-foreground)] mt-1">
              Prompts This Week
            </p>
          </div>

          {/* Weekly Trend */}
          <div className="gradient-border-card glass-card rounded-xl p-6 animate-fade-in delay-400 glow-effect">
            <div className="flex items-start justify-between mb-3">
              <div className="h-10 w-10 rounded-full bg-cyan-500/15 shadow-[0_0_20px_rgba(6,182,212,0.15)] flex items-center justify-center">
                <TrendingUp className="h-5 w-5 text-cyan-400" />
              </div>
            </div>
            <p className="text-2xl font-bold text-[var(--foreground)]">
              {data.trendDelta > 0 ? "+" : ""}
              {data.trendDelta}
            </p>
            <p className="text-xs text-[var(--muted-foreground)] mt-1">
              AES Change vs Last Week
            </p>
          </div>
        </div>
      </div>

      {/* Member Performance Table */}
      {!onlyOneMember && (
        <div className="animate-fade-in delay-200">
          <SectionLabel>Member Performance</SectionLabel>
          <div className="glass-card gradient-border-card rounded-xl p-6">
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
              Team Members
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] border-b border-[var(--border)]">
                    <SortableHeader
                      label="Member"
                      sortKey="name"
                      currentKey={sortKey}
                      asc={sortAsc}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Avg AES"
                      sortKey="avgAES"
                      currentKey={sortKey}
                      asc={sortAsc}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Prompts/Wk"
                      sortKey="promptsThisWeek"
                      currentKey={sortKey}
                      asc={sortAsc}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Best Dimension"
                      sortKey="bestDimension"
                      currentKey={sortKey}
                      asc={sortAsc}
                      onSort={handleSort}
                      className="hidden sm:table-cell"
                    />
                    <SortableHeader
                      label="Trend"
                      sortKey="trend"
                      currentKey={sortKey}
                      asc={sortAsc}
                      onSort={handleSort}
                    />
                  </tr>
                </thead>
                <tbody>
                  {sortedMembers.map((member, idx) => (
                    <tr
                      key={member.id}
                      className={`border-b border-[var(--border)]/30 last:border-0 transition-all duration-200 group hover:bg-[var(--primary)]/[0.03] ${
                        idx % 2 === 1 ? "bg-[var(--secondary)]/20" : ""
                      }`}
                      style={{ borderLeft: "2px solid transparent" }}
                      onMouseEnter={(e) => {
                        (e.currentTarget as HTMLElement).style.borderLeftColor =
                          "var(--primary)";
                      }}
                      onMouseLeave={(e) => {
                        (e.currentTarget as HTMLElement).style.borderLeftColor =
                          "transparent";
                      }}
                    >
                      <td className="py-3 pl-2">
                        <div className="flex items-center gap-2">
                          <div className="h-7 w-7 rounded-full bg-gradient-to-br from-[var(--primary)] to-[var(--primary-dark)] flex items-center justify-center text-[10px] font-bold text-white flex-shrink-0">
                            {member.displayName
                              .split(" ")
                              .map((n) => n[0])
                              .join("")
                              .toUpperCase()
                              .slice(0, 2)}
                          </div>
                          <span className="text-sm font-medium text-[var(--foreground)] truncate max-w-[120px]">
                            {member.displayName}
                          </span>
                        </div>
                      </td>
                      <td className="py-3">
                        <ScoreBadge score={member.avgAES} size="sm" />
                      </td>
                      <td className="py-3 text-[var(--foreground)] text-xs font-medium readout">
                        {member.promptsThisWeek}
                      </td>
                      <td className="py-3 text-[var(--foreground)] text-xs font-medium hidden sm:table-cell">
                        {member.bestDimension}
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-1">
                          <TrendIcon trend={member.trend} />
                          <span
                            className={`text-xs font-medium ${
                              member.trend === "up"
                                ? "text-emerald-400"
                                : member.trend === "down"
                                ? "text-red-400"
                                : "text-[var(--muted-foreground)]"
                            }`}
                          >
                            {member.trend === "up"
                              ? "Improving"
                              : member.trend === "down"
                              ? "Declining"
                              : "Steady"}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Dimension Heatmap */}
      {!onlyOneMember && (
        <div className="animate-fade-in delay-300">
          <SectionLabel>Dimension Analysis</SectionLabel>
          <div className="glass-card gradient-border-card rounded-xl p-6">
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Dimension Heatmap
            </h3>
            <p className="text-xs text-[var(--muted-foreground)] mb-4">
              Score by member and dimension. Green = strong, red = needs work.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] border-b border-[var(--border)]">
                    <th className="pb-3 font-semibold pr-3">Member</th>
                    {DIMENSION_CONFIG.map((dim) => {
                      const Icon = dim.icon;
                      return (
                        <th
                          key={dim.key}
                          className="pb-3 font-semibold text-center px-1"
                          title={DIMENSION_LABELS[dim.key]}
                        >
                          <div className="flex flex-col items-center gap-0.5">
                            <Icon className="h-3.5 w-3.5" />
                            <span className="hidden lg:inline">{dim.label}</span>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sortedMembers.map((member, idx) => (
                    <tr
                      key={member.id}
                      className={`border-b border-[var(--border)]/30 last:border-0 ${
                        idx % 2 === 1 ? "bg-[var(--secondary)]/20" : ""
                      }`}
                    >
                      <td className="py-2 pr-3">
                        <span className="text-xs font-medium text-[var(--foreground)] truncate max-w-[100px] inline-block">
                          {member.displayName}
                        </span>
                      </td>
                      {DIMENSION_CONFIG.map((dim) => {
                        const score = member.dimensions[dim.key] ?? 0;
                        return (
                          <td key={dim.key} className="py-2 px-1 text-center">
                            <span
                              className={`inline-block px-2 py-1 rounded text-xs font-semibold ${heatmapColor(
                                score
                              )}`}
                            >
                              {score || "--"}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Team Trends Chart */}
      <div className="animate-fade-in delay-200">
        <SectionLabel>Trends</SectionLabel>
        <div className="glass-card gradient-border-card rounded-xl p-6">
          <h3 className="text-sm font-semibold text-[var(--foreground)] mb-1 flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-teal-400" />
            Team AES Trend &mdash; Last 30 Days
          </h3>
          <div className="flex items-center gap-4 mb-4 text-xs text-[var(--muted-foreground)]">
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 h-0.5 bg-[#0d9488] rounded" />
              Team Average
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block w-4 h-0.5 rounded"
                style={{
                  backgroundImage:
                    "repeating-linear-gradient(90deg, #06b6d4 0 4px, transparent 4px 7px)",
                }}
              />
              You
            </span>
          </div>
          <TeamTrendChart data={data.dailyTrend} />
        </div>
      </div>

      {/* Training Recommendations */}
      <div className="animate-fade-in delay-300">
        <SectionLabel>Recommendations</SectionLabel>
        <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
          <div
            className="h-1"
            style={{
              background:
                "linear-gradient(90deg, #0d9488, #06b6d4, #10b981, #0d9488)",
              backgroundSize: "200% 100%",
              animation: "gradient-shift 4s ease-in-out infinite",
            }}
          />
          <div className="p-6">
            <div className="flex items-center gap-2.5 mb-4">
              <div className="h-9 w-9 rounded-full bg-amber-500/15 shadow-[0_0_20px_rgba(245,158,11,0.15)] flex items-center justify-center">
                <Lightbulb className="h-4.5 w-4.5 text-amber-400" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">
                  Training Recommendations
                </h3>
                <p className="text-[10px] text-[var(--muted-foreground)]">
                  Based on team performance data
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4 mb-4">
              <p className="text-sm text-[var(--foreground)] leading-relaxed">
                Your team&apos;s weakest area is{" "}
                <span className="font-semibold text-amber-400">
                  {data.weakestDimension.label}
                </span>{" "}
                (avg:{" "}
                <span className="font-semibold text-amber-400">
                  {data.weakestDimension.avg}
                </span>
                ). Consider a team training session focused on this dimension.
              </p>
            </div>

            <div className="space-y-3">
              <p className="readout text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--muted-foreground)] flex items-center gap-1.5">
                <ChevronRight className="h-3 w-3 text-[var(--primary)]" />
                Action Plan
              </p>
              <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                {TRAINING_TIPS[data.weakestDimension.key] ??
                  "Focus on providing more detailed and structured prompts to improve this dimension."}
              </p>

              {/* Secondary weak dimensions */}
              {(() => {
                // Show tips for second and third weakest if they exist
                const dimEntries = DIMENSION_CONFIG.map((d) => {
                  const vals = data.members
                    .map((m) => m.dimensions[d.key] ?? 0)
                    .filter((v) => v > 0);
                  const avg =
                    vals.length > 0
                      ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)
                      : 0;
                  return { ...d, avg };
                })
                  .filter((d) => d.key !== data.weakestDimension.key && d.avg > 0)
                  .sort((a, b) => a.avg - b.avg);

                const nextWeak = dimEntries.slice(0, 2);
                if (nextWeak.length === 0) return null;

                return (
                  <div className="mt-4 pt-4 border-t border-[var(--border)]/50">
                    <p className="readout text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--muted-foreground)] mb-3">
                      Other areas to improve
                    </p>
                    <div className="space-y-2">
                      {nextWeak.map((d) => (
                        <div
                          key={d.key}
                          className="flex items-center justify-between text-xs"
                        >
                          <span className="text-[var(--foreground)] font-medium flex items-center gap-1.5">
                            <d.icon className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                            {DIMENSION_LABELS[d.key]}
                          </span>
                          <span className={scoreColor(d.avg)}>
                            avg: {d.avg}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sortable table header
// ---------------------------------------------------------------------------

function SortableHeader({
  label,
  sortKey,
  currentKey,
  asc,
  onSort,
  className = "",
}: {
  label: string;
  sortKey: SortKey;
  currentKey: SortKey;
  asc: boolean;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const isActive = currentKey === sortKey;
  return (
    <th
      className={`pb-3 font-semibold cursor-pointer select-none hover:text-[var(--foreground)] transition-colors ${className}`}
      onClick={() => onSort(sortKey)}
    >
      <div className="flex items-center gap-1">
        {label}
        <ArrowUpDown
          className={`h-3 w-3 transition-opacity ${
            isActive ? "opacity-100 text-[var(--primary)]" : "opacity-30"
          }`}
        />
      </div>
    </th>
  );
}
