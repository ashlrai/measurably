/**
 * profile-engine.ts
 *
 * Dimension Weighting Engine — custom scoring profiles.
 *
 * Responsibilities:
 *  - Validate and normalize custom dimension weight maps
 *  - Apply a scoring profile to an existing PromptScore (re-weight AES)
 *  - Validate profile shape before DB persistence
 */

import { DimensionKey, PromptScore, ScoringConfig } from './types';
import { scorePrompt } from './engine';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const DIMENSION_KEYS: DimensionKey[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

export const PROFILE_NAME_MAX_LEN = 100;
export const PROFILE_DESCRIPTION_MAX_LEN = 500;
export const MAX_PROFILES_PER_USER = 50;
export const MAX_PROFILES_PER_TEAM = 100;

// ---------------------------------------------------------------------------
// Team / role constants
// ---------------------------------------------------------------------------

export const TEAM_ROLES = ['engineer', 'pm', 'designer', 'analyst'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ScoringProfileData {
  name: string;
  description?: string;
  dimension_weights: Record<DimensionKey, number>;
  preset_templates?: string[];
}

export interface ScoringProfile extends ScoringProfileData {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
}

export interface ProfileValidationResult {
  valid: boolean;
  errors: string[];
}

export interface WeightedScoreResult {
  overall: number;
  normalizedWeights: Record<DimensionKey, number>;
  profile_id: string;
  profile_name: string;
}

// ---------------------------------------------------------------------------
// Team scoring profile types
// ---------------------------------------------------------------------------

export interface TeamScoringProfileData {
  team_id: string;
  role: TeamRole;
  label: string;
  description?: string;
  dimension_weights: Record<DimensionKey, number>;
  is_default?: boolean;
}

export interface TeamScoringProfile extends TeamScoringProfileData {
  id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface TeamProfileValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validate a team scoring profile creation/update payload.
 */
export function validateTeamProfileData(data: unknown): TeamProfileValidationResult {
  const errors: string[] = [];

  if (typeof data !== 'object' || data === null) {
    return { valid: false, errors: ['Profile data must be a plain object'] };
  }

  const d = data as Record<string, unknown>;

  // team_id
  if (typeof d.team_id !== 'string' || d.team_id.trim().length === 0) {
    errors.push('team_id is required and must be a non-empty string');
  }

  // role
  if (!TEAM_ROLES.includes(d.role as TeamRole)) {
    errors.push(`role must be one of: ${TEAM_ROLES.join(', ')}`);
  }

  // label
  if (typeof d.label !== 'string' || d.label.trim().length === 0) {
    errors.push('label is required and must be a non-empty string');
  } else if (d.label.length > PROFILE_NAME_MAX_LEN) {
    errors.push(`label must be at most ${PROFILE_NAME_MAX_LEN} characters`);
  }

  // description (optional)
  if (d.description !== undefined) {
    if (typeof d.description !== 'string') {
      errors.push('description must be a string');
    } else if (d.description.length > PROFILE_DESCRIPTION_MAX_LEN) {
      errors.push(`description must be at most ${PROFILE_DESCRIPTION_MAX_LEN} characters`);
    }
  }

  // dimension_weights
  const weightValidation = validateDimensionWeights(d.dimension_weights);
  errors.push(...weightValidation.errors);

  // is_default (optional boolean)
  if (d.is_default !== undefined && typeof d.is_default !== 'boolean') {
    errors.push('is_default must be a boolean');
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Validate that a raw dimension_weights object has all required keys with
 * non-negative numeric values.  At least one weight must be > 0.
 */
export function validateDimensionWeights(
  weights: unknown
): ProfileValidationResult {
  const errors: string[] = [];

  if (typeof weights !== 'object' || weights === null || Array.isArray(weights)) {
    return { valid: false, errors: ['dimension_weights must be a plain object'] };
  }

  const w = weights as Record<string, unknown>;

  for (const key of DIMENSION_KEYS) {
    if (!(key in w)) {
      errors.push(`Missing required dimension weight: "${key}"`);
      continue;
    }
    const val = w[key];
    if (typeof val !== 'number') {
      errors.push(`dimension_weights["${key}"] must be a number, got ${typeof val}`);
    } else if (!isFinite(val)) {
      errors.push(`dimension_weights["${key}"] must be finite`);
    } else if (val < 0) {
      errors.push(`dimension_weights["${key}"] must be >= 0`);
    }
  }

  // After per-key checks pass, ensure at least one positive weight
  if (errors.length === 0) {
    const typedW = w as Record<DimensionKey, number>;
    const sum = DIMENSION_KEYS.reduce((acc, k) => acc + typedW[k], 0);
    if (sum <= 0) {
      errors.push('At least one dimension weight must be greater than 0');
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate the full profile creation payload.
 */
export function validateProfileData(data: unknown): ProfileValidationResult {
  const errors: string[] = [];

  if (typeof data !== 'object' || data === null) {
    return { valid: false, errors: ['Profile data must be a plain object'] };
  }

  const d = data as Record<string, unknown>;

  // name
  if (typeof d.name !== 'string' || d.name.trim().length === 0) {
    errors.push('name is required and must be a non-empty string');
  } else if (d.name.length > PROFILE_NAME_MAX_LEN) {
    errors.push(`name must be at most ${PROFILE_NAME_MAX_LEN} characters`);
  }

  // description (optional)
  if (d.description !== undefined) {
    if (typeof d.description !== 'string') {
      errors.push('description must be a string');
    } else if (d.description.length > PROFILE_DESCRIPTION_MAX_LEN) {
      errors.push(`description must be at most ${PROFILE_DESCRIPTION_MAX_LEN} characters`);
    }
  }

  // dimension_weights
  const weightValidation = validateDimensionWeights(d.dimension_weights);
  errors.push(...weightValidation.errors);

  // preset_templates (optional)
  if (d.preset_templates !== undefined) {
    if (!Array.isArray(d.preset_templates)) {
      errors.push('preset_templates must be an array of strings');
    } else {
      for (let i = 0; i < (d.preset_templates as unknown[]).length; i++) {
        if (typeof (d.preset_templates as unknown[])[i] !== 'string') {
          errors.push(`preset_templates[${i}] must be a string`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a raw weight map so that weights sum to 1.0.
 * Assumes all weights are >= 0 and the sum is > 0 (validated upstream).
 */
export function normalizeWeights(
  weights: Record<DimensionKey, number>
): Record<DimensionKey, number> {
  const sum = DIMENSION_KEYS.reduce((acc, k) => acc + weights[k], 0);
  const normalized = {} as Record<DimensionKey, number>;
  for (const key of DIMENSION_KEYS) {
    normalized[key] = weights[key] / sum;
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Profile-weighted scoring
// ---------------------------------------------------------------------------

/**
 * Score a prompt using a custom profile's dimension weights.
 * Delegates to the core engine with the profile's normalized weights.
 */
export function scoreWithProfile(
  prompt: string,
  profile: Pick<ScoringProfile, 'id' | 'name' | 'dimension_weights'>
): PromptScore & WeightedScoreResult {
  const normalizedWeights = normalizeWeights(profile.dimension_weights);

  const config: ScoringConfig = { weights: normalizedWeights };
  const baseScore = scorePrompt(prompt, config);

  return {
    ...baseScore,
    overall: baseScore.overall,
    normalizedWeights,
    profile_id: profile.id,
    profile_name: profile.name,
  };
}

/**
 * Re-weight an already-computed PromptScore using a profile's custom weights.
 * Useful when the raw dimension scores are already known (e.g. AI scoring)
 * and only the weighted overall needs to be recomputed.
 *
 * @param dimensionScores - per-dimension scores (0-100 each)
 * @param profile         - the profile to apply
 * @returns new overall score (0-100, rounded) and the normalized weights used
 */
export function reweightScore(
  dimensionScores: Record<DimensionKey, number>,
  profile: Pick<ScoringProfile, 'id' | 'name' | 'dimension_weights'>
): WeightedScoreResult {
  const normalizedWeights = normalizeWeights(profile.dimension_weights);

  let weighted = 0;
  for (const key of DIMENSION_KEYS) {
    weighted += (dimensionScores[key] ?? 0) * normalizedWeights[key];
  }

  return {
    overall: Math.round(weighted),
    normalizedWeights,
    profile_id: profile.id,
    profile_name: profile.name,
  };
}
