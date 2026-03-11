"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import {
  Swords,
  Timer,
  Trophy,
  Copy,
  Users,
  Zap,
  Target,
  TrendingUp,
  Star,
  Flame,
  BarChart3,
  Plus,
  X,
  Check,
  Crown,
  Loader2,
  ExternalLink,
  ArrowRight,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import ScoreBadge from "@/components/ui/score-badge";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Duel {
  id: string;
  challenger_id: string;
  opponent_id: string | null;
  dimension: string;
  status: "pending" | "active" | "completed";
  invite_code: string;
  challenger_score: number;
  opponent_score: number;
  challenger_prompts: number;
  opponent_prompts: number;
  winner_id: string | null;
  starts_at: string;
  ends_at: string;
  created_at: string;
  time_remaining_ms: number;
  is_challenger: boolean;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DIMENSIONS: { key: string; label: string; icon: React.ElementType; color: string }[] = [
  { key: "overall", label: "Overall AES", icon: Trophy, color: "#f59e0b" },
  { key: "specificity", label: "Specificity", icon: Target, color: "#0d9488" },
  { key: "contextEngineering", label: "Context Engineering", icon: Zap, color: "#8b5cf6" },
  { key: "taskDecomposition", label: "Task Decomposition", icon: BarChart3, color: "#3b82f6" },
  { key: "iterationQuality", label: "Iteration Quality", icon: TrendingUp, color: "#10b981" },
  { key: "tokenEfficiency", label: "Token Efficiency", icon: Flame, color: "#ef4444" },
  { key: "outputSpecification", label: "Output Specification", icon: Star, color: "#f97316" },
];

function getDimension(key: string) {
  return DIMENSIONS.find((d) => d.key === key) ?? DIMENSIONS[0];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTimeRemaining(ms: number): string {
  if (ms <= 0) return "Ended";
  const hours = Math.floor(ms / (1000 * 60 * 60));
  const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((ms % (1000 * 60)) / 1000);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function scoreColor(score: number): string {
  if (score >= 86) return "text-emerald-400";
  if (score >= 71) return "text-green-400";
  if (score >= 51) return "text-yellow-400";
  if (score >= 31) return "text-orange-400";
  return "text-red-400";
}

// ---------------------------------------------------------------------------
// useDuels hook
// ---------------------------------------------------------------------------

function useDuels() {
  const { session } = useAuth();
  const [duels, setDuels] = useState<Duel[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDuels = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      const res = await fetch("/api/duels", {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error("Failed to fetch duels");
      const data = await res.json();
      setDuels(data.duels ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load duels");
    } finally {
      setIsLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    fetchDuels();
    const interval = setInterval(fetchDuels, 15_000);
    return () => clearInterval(interval);
  }, [fetchDuels]);

  const createDuel = useCallback(
    async (dimension: string) => {
      if (!session?.access_token) return null;
      const res = await fetch("/api/duels", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ dimension }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to create duel");
      }
      const data = await res.json();
      await fetchDuels();
      return data;
    },
    [session?.access_token, fetchDuels]
  );

  const joinDuel = useCallback(
    async (duelId: string, inviteCode: string) => {
      if (!session?.access_token) return null;
      const res = await fetch(`/api/duels/${duelId}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "join", invite_code: inviteCode }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to join duel");
      }
      const data = await res.json();
      await fetchDuels();
      return data;
    },
    [session?.access_token, fetchDuels]
  );

  return { duels, isLoading, error, createDuel, joinDuel, refetch: fetchDuels };
}

// ---------------------------------------------------------------------------
// Create Duel Modal
// ---------------------------------------------------------------------------

function CreateDuelModal({
  isOpen,
  onClose,
  onCreate,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (dimension: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState("overall");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    try {
      await onCreate(selected);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create duel");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative glass-card rounded-2xl p-6 w-full max-w-md animate-fade-in border border-[var(--border)]">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/5 transition-colors"
          aria-label="Close modal"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div
            className="h-10 w-10 rounded-xl flex items-center justify-center"
            style={{
              background: "linear-gradient(135deg, rgba(13,148,136,0.2), rgba(6,182,212,0.15))",
              border: "1px solid rgba(13,148,136,0.3)",
            }}
          >
            <Swords className="h-5 w-5 text-[var(--primary)]" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-[var(--foreground)]">Create a Duel</h2>
            <p className="text-xs text-[var(--muted-foreground)]">
              Choose a dimension to compete on for 24 hours
            </p>
          </div>
        </div>

        {/* Dimension picker */}
        <div className="grid grid-cols-1 gap-2 mb-5">
          {DIMENSIONS.map((dim) => {
            const Icon = dim.icon;
            const isSelected = selected === dim.key;
            return (
              <button
                key={dim.key}
                onClick={() => setSelected(dim.key)}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl text-left text-sm font-medium transition-all duration-200 ${
                  isSelected
                    ? "bg-[var(--primary)]/15 text-[var(--foreground)] ring-1 ring-[var(--primary)]/40"
                    : "bg-[var(--secondary)]/50 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
                }`}
              >
                <Icon
                  className="h-4 w-4 flex-shrink-0"
                  style={{ color: isSelected ? dim.color : undefined }}
                />
                {dim.label}
                {isSelected && (
                  <Check className="h-4 w-4 ml-auto text-[var(--primary)]" />
                )}
              </button>
            );
          })}
        </div>

        {error && (
          <p className="text-xs text-red-400 mb-3">{error}</p>
        )}

        <button
          onClick={handleCreate}
          disabled={creating}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 hover:scale-[1.01] disabled:opacity-50 disabled:cursor-not-allowed"
          style={{
            background: "linear-gradient(135deg, #0d9488, #06b6d4)",
            boxShadow: "0 0 20px rgba(13,148,136,0.3)",
          }}
        >
          {creating ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Swords className="h-4 w-4" />
          )}
          {creating ? "Creating..." : "Create Challenge"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Duel Countdown Timer
// ---------------------------------------------------------------------------

function CountdownTimer({ endsAt }: { endsAt: string }) {
  const [remaining, setRemaining] = useState(
    Math.max(0, new Date(endsAt).getTime() - Date.now())
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setRemaining(Math.max(0, new Date(endsAt).getTime() - Date.now()));
    }, 1000);
    return () => clearInterval(interval);
  }, [endsAt]);

  const ended = remaining <= 0;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
        ended
          ? "text-red-400"
          : remaining < 3600000
          ? "text-amber-400"
          : "text-[var(--muted-foreground)]"
      }`}
    >
      <Timer className="h-3.5 w-3.5" />
      {ended ? "Time's up!" : formatTimeRemaining(remaining)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Score Bar (side-by-side comparison)
// ---------------------------------------------------------------------------

function ScoreBar({
  leftScore,
  rightScore,
  leftLabel,
  rightLabel,
  color,
}: {
  leftScore: number;
  rightScore: number;
  leftLabel: string;
  rightLabel: string;
  color: string;
}) {
  const maxScore = Math.max(leftScore, rightScore, 1);
  const leftWidth = (leftScore / 100) * 100;
  const rightWidth = (rightScore / 100) * 100;

  return (
    <div className="space-y-2">
      {/* Labels */}
      <div className="flex justify-between text-xs">
        <span className={leftScore >= rightScore && leftScore > 0 ? "text-emerald-400 font-semibold" : "text-[var(--muted-foreground)]"}>
          {leftLabel}: {leftScore}
        </span>
        <span className={rightScore > leftScore ? "text-emerald-400 font-semibold" : "text-[var(--muted-foreground)]"}>
          {rightLabel}: {rightScore}
        </span>
      </div>

      {/* Bars */}
      <div className="flex gap-1 h-3">
        <div className="flex-1 rounded-l-full bg-[var(--secondary)] overflow-hidden flex justify-end">
          <div
            className="h-full rounded-l-full transition-all duration-700"
            style={{
              width: `${leftWidth}%`,
              background: leftScore >= rightScore
                ? `linear-gradient(90deg, ${color}66, ${color})`
                : `${color}44`,
              boxShadow: leftScore >= rightScore ? `0 0 8px ${color}44` : "none",
            }}
          />
        </div>
        <div className="flex-1 rounded-r-full bg-[var(--secondary)] overflow-hidden">
          <div
            className="h-full rounded-r-full transition-all duration-700"
            style={{
              width: `${rightWidth}%`,
              background: rightScore > leftScore
                ? `linear-gradient(90deg, ${color}, ${color}66)`
                : `${color}44`,
              boxShadow: rightScore > leftScore ? `0 0 8px ${color}44` : "none",
            }}
          />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Active Duel Card
// ---------------------------------------------------------------------------

function ActiveDuelCard({ duel }: { duel: Duel }) {
  const dim = getDimension(duel.dimension);
  const Icon = dim.icon;

  const yourScore = duel.is_challenger ? duel.challenger_score : duel.opponent_score;
  const theirScore = duel.is_challenger ? duel.opponent_score : duel.challenger_score;
  const yourPrompts = duel.is_challenger ? duel.challenger_prompts : duel.opponent_prompts;
  const theirPrompts = duel.is_challenger ? duel.opponent_prompts : duel.challenger_prompts;
  const winning = yourScore > theirScore;
  const tied = yourScore === theirScore;

  return (
    <div
      className="glass-card rounded-2xl p-5 animate-fade-in transition-all duration-300 hover:scale-[1.01] relative overflow-hidden"
      style={{
        borderColor: `${dim.color}22`,
        boxShadow: `0 0 20px ${dim.color}08`,
      }}
    >
      {/* Dimension accent */}
      <div
        className="absolute top-0 left-0 right-0 h-[2px]"
        style={{ background: `linear-gradient(90deg, ${dim.color}88, ${dim.color}22)` }}
      />

      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div
            className="h-9 w-9 rounded-lg flex items-center justify-center"
            style={{
              background: `${dim.color}15`,
              border: `1px solid ${dim.color}30`,
            }}
          >
            <Icon className="h-4.5 w-4.5" style={{ color: dim.color }} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--foreground)]">
              {dim.label} Duel
            </h3>
            <CountdownTimer endsAt={duel.ends_at} />
          </div>
        </div>
        <div
          className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
            winning
              ? "bg-emerald-500/15 text-emerald-400"
              : tied
              ? "bg-yellow-500/15 text-yellow-400"
              : "bg-red-500/15 text-red-400"
          }`}
        >
          {winning ? "Winning" : tied ? "Tied" : "Losing"}
        </div>
      </div>

      {/* Score comparison */}
      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="text-center">
          <p className={`text-2xl font-black readout ${winning || tied ? scoreColor(yourScore) : "text-[var(--muted-foreground)]"}`}>
            {yourScore}
          </p>
          <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-0.5">
            You ({yourPrompts} prompts)
          </p>
        </div>
        <div className="flex items-center justify-center">
          <span className="text-xs font-bold text-[var(--muted-foreground)] uppercase">vs</span>
        </div>
        <div className="text-center">
          <p className={`text-2xl font-black readout ${!winning && !tied ? scoreColor(theirScore) : "text-[var(--muted-foreground)]"}`}>
            {theirScore}
          </p>
          <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-0.5">
            Opponent ({theirPrompts} prompts)
          </p>
        </div>
      </div>

      {/* Progress bar */}
      <ScoreBar
        leftScore={yourScore}
        rightScore={theirScore}
        leftLabel="You"
        rightLabel="Opponent"
        color={dim.color}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pending Duel Card
// ---------------------------------------------------------------------------

function PendingDuelCard({ duel }: { duel: Duel }) {
  const [copied, setCopied] = useState(false);
  const dim = getDimension(duel.dimension);
  const Icon = dim.icon;

  const inviteLink = `${window.location.origin}/dashboard/duels?join=${duel.invite_code}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback: select and copy
    }
  };

  return (
    <div className="glass-card rounded-2xl p-5 animate-fade-in">
      <div className="flex items-center gap-3 mb-4">
        <div
          className="h-9 w-9 rounded-lg flex items-center justify-center"
          style={{
            background: `${dim.color}15`,
            border: `1px solid ${dim.color}30`,
          }}
        >
          <Icon className="h-4.5 w-4.5" style={{ color: dim.color }} />
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-bold text-[var(--foreground)]">
            {dim.label} Duel
          </h3>
          <p className="text-[10px] text-[var(--muted-foreground)]">
            Waiting for an opponent to join...
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-400">
          Pending
        </span>
      </div>

      {/* Invite link */}
      <div className="flex items-center gap-2">
        <div className="flex-1 bg-[var(--secondary)] rounded-lg px-3 py-2 text-xs text-[var(--muted-foreground)] truncate font-mono">
          {inviteLink}
        </div>
        <button
          onClick={copyLink}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all duration-200 ${
            copied
              ? "bg-emerald-500/15 text-emerald-400"
              : "bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20"
          }`}
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Completed Duel Card
// ---------------------------------------------------------------------------

function CompletedDuelCard({ duel }: { duel: Duel }) {
  const dim = getDimension(duel.dimension);
  const Icon = dim.icon;

  const yourScore = duel.is_challenger ? duel.challenger_score : duel.opponent_score;
  const theirScore = duel.is_challenger ? duel.opponent_score : duel.challenger_score;
  const userId = duel.is_challenger ? duel.challenger_id : duel.opponent_id;
  const won = duel.winner_id === userId;
  const tied = duel.winner_id === null && duel.status === "completed";

  return (
    <div
      className={`glass-card rounded-2xl p-5 animate-fade-in relative overflow-hidden transition-all duration-300 hover:scale-[1.01] ${
        won ? "ring-1 ring-amber-500/20" : ""
      }`}
      style={
        won
          ? { boxShadow: "0 0 24px rgba(245,158,11,0.08)" }
          : {}
      }
    >
      {/* Winner glow */}
      {won && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: "rgba(245, 158, 11, 0.02)" }}
        />
      )}

      <div className="relative flex items-center justify-between mb-3">
        <div className="flex items-center gap-3">
          <div
            className="h-9 w-9 rounded-lg flex items-center justify-center"
            style={{
              background: `${dim.color}15`,
              border: `1px solid ${dim.color}30`,
            }}
          >
            <Icon className="h-4.5 w-4.5" style={{ color: dim.color }} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--foreground)]">
              {dim.label} Duel
            </h3>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              Ended {new Date(duel.ends_at).toLocaleDateString()}
            </p>
          </div>
        </div>

        {/* Result badge */}
        <div
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold ${
            won
              ? "bg-amber-500/15 text-amber-400"
              : tied
              ? "bg-yellow-500/15 text-yellow-400"
              : "bg-[var(--secondary)] text-[var(--muted-foreground)]"
          }`}
          style={
            won ? { boxShadow: "0 0 12px rgba(245,158,11,0.15)" } : {}
          }
        >
          {won && <Crown className="h-3.5 w-3.5" />}
          {won ? "Victory!" : tied ? "Draw" : "Defeat"}
        </div>
      </div>

      {/* Final scores */}
      <div className="flex items-center justify-center gap-6">
        <div className="text-center">
          <p className={`text-xl font-black readout ${won || tied ? scoreColor(yourScore) : "text-[var(--muted-foreground)]"}`}>
            {yourScore}
          </p>
          <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">You</p>
        </div>
        <span className="text-xs font-bold text-[var(--muted-foreground)]">vs</span>
        <div className="text-center">
          <p className={`text-xl font-black readout ${!won && !tied ? scoreColor(theirScore) : "text-[var(--muted-foreground)]"}`}>
            {theirScore}
          </p>
          <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">Opponent</p>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Join Section
// ---------------------------------------------------------------------------

function JoinSection({
  initialCode,
  onJoin,
}: {
  initialCode: string;
  onJoin: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState(initialCode);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleJoin = async () => {
    if (!code.trim()) return;
    setJoining(true);
    setError(null);
    try {
      await onJoin(code.trim());
      setSuccess(true);
      setCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to join duel");
    } finally {
      setJoining(false);
    }
  };

  return (
    <section className="animate-fade-in">
      <h2 className="text-sm font-semibold text-[var(--foreground)] mb-3 flex items-center gap-2 uppercase tracking-wider">
        <Users className="h-4 w-4 text-[var(--primary)]" />
        Join a Duel
      </h2>
      <div className="glass-card rounded-2xl p-5">
        <p className="text-xs text-[var(--muted-foreground)] mb-3">
          Enter an invite code from a friend to join their challenge.
        </p>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
              setSuccess(false);
            }}
            placeholder="Enter invite code..."
            maxLength={8}
            className="flex-1 bg-[var(--secondary)] rounded-lg px-3 py-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none focus:ring-1 focus:ring-[var(--primary)]/40 font-mono transition-all"
          />
          <button
            onClick={handleJoin}
            disabled={joining || !code.trim()}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              background: "linear-gradient(135deg, #0d9488, #06b6d4)",
              boxShadow: "0 0 12px rgba(13,148,136,0.2)",
            }}
          >
            {joining ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowRight className="h-4 w-4" />
            )}
            Join
          </button>
        </div>
        {error && <p className="text-xs text-red-400 mt-2">{error}</p>}
        {success && (
          <p className="text-xs text-emerald-400 mt-2 flex items-center gap-1">
            <Check className="h-3 w-3" /> Joined successfully!
          </p>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Empty State
// ---------------------------------------------------------------------------

function EmptyState({ onCreateClick }: { onCreateClick: () => void }) {
  return (
    <div className="glass-card rounded-2xl p-8 text-center animate-fade-in">
      <div
        className="mx-auto h-16 w-16 rounded-2xl flex items-center justify-center mb-4"
        style={{
          background: "linear-gradient(135deg, rgba(13,148,136,0.15), rgba(6,182,212,0.1))",
          border: "1px solid rgba(13,148,136,0.2)",
          boxShadow: "0 0 24px rgba(13,148,136,0.1)",
        }}
      >
        <Swords className="h-8 w-8 text-[var(--primary)]" />
      </div>
      <h3 className="text-lg font-bold text-[var(--foreground)] mb-2">
        No duels yet
      </h3>
      <p className="text-sm text-[var(--muted-foreground)] mb-5 max-w-sm mx-auto">
        Challenge a friend to a 24-hour scoring duel on any dimension. Share your invite link and see who writes better prompts.
      </p>
      <button
        onClick={onCreateClick}
        className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 hover:scale-[1.02]"
        style={{
          background: "linear-gradient(135deg, #0d9488, #06b6d4)",
          boxShadow: "0 0 20px rgba(13,148,136,0.3)",
        }}
      >
        <Swords className="h-4 w-4" />
        Create Your First Duel
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function DuelsPage() {
  const searchParams = useSearchParams();
  const joinCode = searchParams.get("join") ?? "";

  const { duels, isLoading, error, createDuel, joinDuel, refetch } = useDuels();
  const [modalOpen, setModalOpen] = useState(false);
  const [inviteResult, setInviteResult] = useState<{ link: string } | null>(null);

  // Sort duels into categories
  const activeDuels = duels.filter((d) => d.status === "active");
  const pendingDuels = duels.filter((d) => d.status === "pending");
  const completedDuels = duels.filter((d) => d.status === "completed");
  const hasDuels = duels.length > 0;

  // Stats
  const wins = completedDuels.filter(
    (d) => d.winner_id === (d.is_challenger ? d.challenger_id : d.opponent_id)
  ).length;
  const losses = completedDuels.filter(
    (d) => d.winner_id !== null && d.winner_id !== (d.is_challenger ? d.challenger_id : d.opponent_id)
  ).length;
  const ties = completedDuels.filter((d) => d.winner_id === null).length;

  const handleCreate = async (dimension: string) => {
    const result = await createDuel(dimension);
    if (result?.invite_link) {
      setInviteResult({ link: result.invite_link });
    }
  };

  const handleJoin = async (code: string) => {
    // Find the duel by invite code — we need to search across all pending duels
    // The API will validate the invite code on the server side
    // We need to find the duel ID first — use a fetch to find it
    const res = await fetch(`/api/duels`, {
      headers: { Authorization: `Bearer ${(window as unknown as { __session?: { access_token: string } }).__session?.access_token ?? ""}` },
    });

    // Since we might not have the duel in our list (it belongs to someone else),
    // we do a two-step: first find all duels, then try to join.
    // For simplicity, we'll query with invite code in the join request body
    // and the API will match it.

    // Actually, the join API requires a duel ID. Let's use a search endpoint approach:
    // We'll try joining each pending duel we can find. But better: expose a lookup.
    // For now, let's query supabase directly for the invite code.
    const supabase = createBrowserClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: matchingDuels } = await (supabase.from("duels") as any)
      .select("id, invite_code")
      .eq("invite_code", code)
      .eq("status", "pending")
      .limit(1);

    if (!matchingDuels || matchingDuels.length === 0) {
      throw new Error("No pending duel found with that invite code");
    }

    await joinDuel(matchingDuels[0].id, code);
  };

  if (isLoading) {
    return (
      <div className="max-w-4xl mx-auto space-y-6 pb-20 lg:pb-0">
        <div>
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-96 mt-2" />
        </div>
        <Skeleton className="h-12 w-40" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
        <Skeleton className="h-32" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="animate-fade-in">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="relative">
              <Swords
                className="h-7 w-7 text-[var(--primary)]"
                style={{ filter: "drop-shadow(0 0 8px rgba(13,148,136,0.4))" }}
              />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-[var(--foreground)]">
                Dimension Duels
              </h1>
              <p className="text-sm text-[var(--muted-foreground)]">
                Challenge anyone to a 24-hour scoring duel on any dimension
              </p>
            </div>
          </div>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 hover:scale-[1.02] self-start sm:self-auto"
            style={{
              background: "linear-gradient(135deg, #0d9488, #06b6d4)",
              boxShadow: "0 0 20px rgba(13,148,136,0.3)",
            }}
          >
            <Plus className="h-4 w-4" />
            Create Duel
          </button>
        </div>
      </div>

      {/* Stats bar */}
      {completedDuels.length > 0 && (
        <div className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-6 text-xs text-[var(--muted-foreground)] animate-fade-in">
          <span className="flex items-center gap-1.5">
            <span className="lumi-dot" />
            Total: <strong className="text-[var(--foreground)]">{duels.length}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <Crown className="h-3 w-3 text-amber-400" />
            Wins: <strong className="text-emerald-400">{wins}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            Losses: <strong className="text-red-400">{losses}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            Ties: <strong className="text-yellow-400">{ties}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            Active: <strong className="text-[var(--primary)]">{activeDuels.length}</strong>
          </span>
        </div>
      )}

      {/* No duels empty state */}
      {!hasDuels && !joinCode && (
        <EmptyState onCreateClick={() => setModalOpen(true)} />
      )}

      {/* Active Duels */}
      {activeDuels.length > 0 && (
        <section className="animate-fade-in">
          <h2 className="text-sm font-semibold text-[var(--foreground)] mb-3 flex items-center gap-2 uppercase tracking-wider">
            <Zap className="h-4 w-4 text-emerald-400" />
            Active Duels
            <span className="text-[10px] font-normal text-[var(--muted-foreground)] ml-1">
              ({activeDuels.length})
            </span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeDuels.map((d) => (
              <ActiveDuelCard key={d.id} duel={d} />
            ))}
          </div>
        </section>
      )}

      {/* Pending Duels */}
      {pendingDuels.length > 0 && (
        <section className="animate-fade-in">
          <h2 className="text-sm font-semibold text-[var(--foreground)] mb-3 flex items-center gap-2 uppercase tracking-wider">
            <Timer className="h-4 w-4 text-amber-400" />
            Pending Duels
            <span className="text-[10px] font-normal text-[var(--muted-foreground)] ml-1">
              ({pendingDuels.length})
            </span>
          </h2>
          <div className="grid grid-cols-1 gap-4">
            {pendingDuels.map((d) => (
              <PendingDuelCard key={d.id} duel={d} />
            ))}
          </div>
        </section>
      )}

      {/* Join a Duel */}
      <JoinSection initialCode={joinCode} onJoin={handleJoin} />

      {/* Completed Duels */}
      {completedDuels.length > 0 && (
        <section className="animate-fade-in">
          <h2 className="text-sm font-semibold text-[var(--foreground)] mb-3 flex items-center gap-2 uppercase tracking-wider">
            <Trophy className="h-4 w-4 text-amber-400" />
            Completed Duels
            <span className="text-[10px] font-normal text-[var(--muted-foreground)] ml-1">
              ({completedDuels.length})
            </span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {completedDuels.map((d) => (
              <CompletedDuelCard key={d.id} duel={d} />
            ))}
          </div>
        </section>
      )}

      {/* Create modal */}
      <CreateDuelModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreate={handleCreate}
      />
    </div>
  );
}
