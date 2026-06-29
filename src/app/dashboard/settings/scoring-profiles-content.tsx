"use client";

import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";
import { LoadingButton } from "@/components/ui/loading-button";
import { DIMENSION_KEYS, TEAM_ROLES, type TeamRole } from "@/lib/scoring/profile-engine";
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

const ROLE_LABELS: Record<TeamRole, string> = {
  engineer: "Engineer",
  pm: "Product Manager",
  designer: "Designer",
  analyst: "Analyst",
};

const ROLE_DEFAULTS: Record<TeamRole, Record<DimensionKey, number>> = {
  engineer: {
    specificity: 0.20,
    contextEngineering: 0.15,
    taskDecomposition: 0.25,
    iterationQuality: 0.10,
    tokenEfficiency: 0.20,
    outputSpecification: 0.10,
  },
  pm: {
    specificity: 0.25,
    contextEngineering: 0.25,
    taskDecomposition: 0.20,
    iterationQuality: 0.10,
    tokenEfficiency: 0.05,
    outputSpecification: 0.15,
  },
  designer: {
    specificity: 0.20,
    contextEngineering: 0.20,
    taskDecomposition: 0.15,
    iterationQuality: 0.20,
    tokenEfficiency: 0.05,
    outputSpecification: 0.20,
  },
  analyst: {
    specificity: 0.25,
    contextEngineering: 0.20,
    taskDecomposition: 0.20,
    iterationQuality: 0.15,
    tokenEfficiency: 0.10,
    outputSpecification: 0.10,
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeWeightsLocal(weights: Record<DimensionKey, number>): Record<DimensionKey, number> {
  const sum = DIMENSION_KEYS.reduce((acc, k) => acc + (weights[k] ?? 0), 0);
  if (sum <= 0) return weights;
  const result = {} as Record<DimensionKey, number>;
  for (const k of DIMENSION_KEYS) {
    result[k] = Math.round((weights[k] / sum) * 100) / 100;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TeamProfile {
  id: string;
  team_id: string;
  role: TeamRole;
  label: string;
  description: string;
  dimension_weights: Record<DimensionKey, number>;
  is_default: boolean;
}

// ---------------------------------------------------------------------------
// Weight Sliders sub-component
// ---------------------------------------------------------------------------

function WeightSliders({
  weights,
  onChange,
}: {
  weights: Record<DimensionKey, number>;
  onChange: (key: DimensionKey, value: number) => void;
}) {
  const sum = DIMENSION_KEYS.reduce((acc, k) => acc + (weights[k] ?? 0), 0);
  const pct = sum > 0 ? Math.round(sum * 100) : 0;

  return (
    <div className="space-y-3">
      {DIMENSION_KEYS.map((key) => (
        <div key={key} className="space-y-1">
          <div className="flex justify-between text-sm">
            <label className="font-medium text-gray-700">{DIMENSION_LABELS[key]}</label>
            <span className="text-gray-500">{Math.round((weights[key] ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round((weights[key] ?? 0) * 100)}
            onChange={(e) => onChange(key, parseInt(e.target.value, 10) / 100)}
            className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
          />
        </div>
      ))}
      <p className={`text-xs ${Math.abs(pct - 100) > 1 ? "text-amber-600" : "text-gray-400"}`}>
        Total: {pct}% {Math.abs(pct - 100) > 1 ? "(will be normalized to 100%)" : ""}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ScoringProfilesContent({ teamId }: { teamId?: string }) {
  const { user, session } = useAuth();
  const { toast } = useToast();

  const [selectedRole, setSelectedRole] = useState<TeamRole>("engineer");
  const [profiles, setProfiles] = useState<TeamProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applyingDefaults, setApplyingDefaults] = useState(false);

  const [editLabel, setEditLabel] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editWeights, setEditWeights] = useState<Record<DimensionKey, number>>(
    ROLE_DEFAULTS["engineer"]
  );
  const [editIsDefault, setEditIsDefault] = useState(false);

  // -------------------------------------------------------------------------
  // Load profiles for selected team + role
  // -------------------------------------------------------------------------

  const loadProfiles = useCallback(async () => {
    if (!teamId || !session?.access_token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ team_id: teamId, role: selectedRole });
      const res = await fetch(`/api/scoring/profiles?${params}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error("Failed to load profiles");
      const json = await res.json();
      setProfiles(json.profiles ?? []);
    } catch {
      toast({ title: "Error", description: "Could not load scoring profiles", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [teamId, selectedRole, session, toast]);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  // Pre-fill form when a role changes — use existing default if present
  useEffect(() => {
    const defaultProfile = profiles.find((p) => p.is_default);
    if (defaultProfile) {
      setEditLabel(defaultProfile.label);
      setEditDescription(defaultProfile.description ?? "");
      setEditWeights(defaultProfile.dimension_weights as Record<DimensionKey, number>);
      setEditIsDefault(true);
    } else {
      setEditLabel(`${ROLE_LABELS[selectedRole]} Default`);
      setEditDescription(`Default scoring weights for ${ROLE_LABELS[selectedRole]} role`);
      setEditWeights(ROLE_DEFAULTS[selectedRole]);
      setEditIsDefault(true);
    }
  }, [profiles, selectedRole]);

  // -------------------------------------------------------------------------
  // Save profile
  // -------------------------------------------------------------------------

  const handleSave = async () => {
    if (!teamId || !session?.access_token) return;
    if (!editLabel.trim()) {
      toast({ title: "Validation error", description: "Label is required", type: "error" });
      return;
    }

    setSaving(true);
    try {
      const normalizedWeights = normalizeWeightsLocal(editWeights);
      const res = await fetch("/api/scoring/profiles", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          team_id: teamId,
          role: selectedRole,
          label: editLabel,
          description: editDescription,
          dimension_weights: normalizedWeights,
          is_default: editIsDefault,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.details?.join(", ") ?? json.error ?? "Save failed");
      }

      toast({ title: "Profile saved", description: `${editLabel} saved for ${ROLE_LABELS[selectedRole]}`, type: "success" });
      await loadProfiles();
    } catch (err: unknown) {
      toast({
        title: "Error",
        description: err instanceof Error ? err.message : "Failed to save profile",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // Apply defaults for all roles
  // -------------------------------------------------------------------------

  const handleApplyAllDefaults = async () => {
    if (!teamId || !session?.access_token) return;
    setApplyingDefaults(true);
    try {
      const assignments = TEAM_ROLES.map((role) => ({
        role,
        dimension_weights: ROLE_DEFAULTS[role],
        label: `${ROLE_LABELS[role]} Default`,
        description: `Default scoring weights for ${ROLE_LABELS[role]} role`,
      }));

      const res = await fetch("/api/scoring/profiles/apply-to-team", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ team_id: teamId, assignments }),
      });

      const json = await res.json();
      if (!res.ok && res.status !== 207) {
        throw new Error(json.error ?? "Apply failed");
      }

      const appliedCount = (json.applied ?? []).length;
      toast({
        title: "Defaults applied",
        description: `Set default profiles for ${appliedCount} role${appliedCount !== 1 ? "s" : ""}`,
        type: "success",
      });
      await loadProfiles();
    } catch (err: unknown) {
      toast({
        title: "Error",
        description: err instanceof Error ? err.message : "Failed to apply defaults",
        type: "error",
      });
    } finally {
      setApplyingDefaults(false);
    }
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  if (!user) return null;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900">Scoring Profiles</h3>
        <p className="mt-1 text-sm text-gray-500">
          Customize dimension weights by role. Engineers weight efficiency, PMs weight clarity.
          Default profiles are automatically applied when team members score prompts.
        </p>
      </div>

      {/* Role picker */}
      <div className="flex flex-wrap gap-2">
        {TEAM_ROLES.map((role) => (
          <button
            key={role}
            onClick={() => setSelectedRole(role)}
            className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
              selectedRole === role
                ? "bg-indigo-600 text-white"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200"
            }`}
          >
            {ROLE_LABELS[role]}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-sm text-gray-400">Loading profiles…</div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Profile Label</label>
              <input
                type="text"
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
                maxLength={100}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                placeholder={`${ROLE_LABELS[selectedRole]} weights`}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
              <input
                type="text"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                maxLength={500}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                placeholder="Optional description"
              />
            </div>
          </div>

          <WeightSliders
            weights={editWeights}
            onChange={(key, value) =>
              setEditWeights((prev) => ({ ...prev, [key]: value }))
            }
          />

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="is_default"
              checked={editIsDefault}
              onChange={(e) => setEditIsDefault(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
            />
            <label htmlFor="is_default" className="text-sm text-gray-700">
              Set as default for all {ROLE_LABELS[selectedRole]}s on this team
            </label>
          </div>

          <div className="flex items-center gap-3">
            <LoadingButton loading={saving} onClick={handleSave} className="text-sm">
              Save Profile
            </LoadingButton>
            <LoadingButton
              loading={applyingDefaults}
              onClick={handleApplyAllDefaults}
              className="text-sm border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 rounded-lg px-4 py-2"
            >
              Apply Preset Defaults for All Roles
            </LoadingButton>
          </div>
        </div>
      )}

      {/* Existing profiles list */}
      {profiles.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium text-gray-700">
            Saved {ROLE_LABELS[selectedRole]} Profiles
          </h4>
          <div className="space-y-2">
            {profiles.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-4 py-3"
              >
                <div>
                  <span className="text-sm font-medium text-gray-800">{p.label}</span>
                  {p.is_default && (
                    <span className="ml-2 text-xs bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full">
                      Default
                    </span>
                  )}
                  {p.description && (
                    <p className="text-xs text-gray-400 mt-0.5">{p.description}</p>
                  )}
                </div>
                <button
                  onClick={() => {
                    setEditLabel(p.label);
                    setEditDescription(p.description ?? "");
                    setEditWeights(p.dimension_weights as Record<DimensionKey, number>);
                    setEditIsDefault(p.is_default);
                  }}
                  className="text-xs text-indigo-600 hover:underline"
                >
                  Edit
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
