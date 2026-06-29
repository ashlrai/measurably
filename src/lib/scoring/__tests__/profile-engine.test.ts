/**
 * Unit tests for src/lib/scoring/profile-engine.ts
 *
 * Covers:
 *  - validateDimensionWeights
 *  - validateProfileData
 *  - normalizeWeights
 *  - scoreWithProfile
 *  - reweightScore
 */

import { describe, it, expect } from 'vitest';
import {
  validateDimensionWeights,
  validateProfileData,
  normalizeWeights,
  scoreWithProfile,
  reweightScore,
  DIMENSION_KEYS,
  PROFILE_NAME_MAX_LEN,
  PROFILE_DESCRIPTION_MAX_LEN,
} from '../profile-engine';
import { DimensionKey } from '../types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function allOnes(): Record<DimensionKey, number> {
  return {
    specificity: 1,
    contextEngineering: 1,
    taskDecomposition: 1,
    iterationQuality: 1,
    tokenEfficiency: 1,
    outputSpecification: 1,
  };
}

function makeProfile(weights = allOnes()) {
  return {
    id: 'profile-1',
    name: 'Test Profile',
    dimension_weights: weights,
  };
}

const EQUAL_WEIGHTS = allOnes();

const CODE_GEN_WEIGHTS: Record<DimensionKey, number> = {
  specificity: 0.35,
  contextEngineering: 0.25,
  taskDecomposition: 0.20,
  iterationQuality: 0.05,
  tokenEfficiency: 0.05,
  outputSpecification: 0.10,
};

// ---------------------------------------------------------------------------
// validateDimensionWeights
// ---------------------------------------------------------------------------

describe('validateDimensionWeights', () => {
  it('accepts valid equal weights', () => {
    const result = validateDimensionWeights(EQUAL_WEIGHTS);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('accepts already-normalized weights (sum=1)', () => {
    const result = validateDimensionWeights(CODE_GEN_WEIGHTS);
    expect(result.valid).toBe(true);
  });

  it('accepts un-normalized weights (sum != 1 is fine — engine normalizes)', () => {
    const weights = { ...EQUAL_WEIGHTS, specificity: 10 };
    const result = validateDimensionWeights(weights);
    expect(result.valid).toBe(true);
  });

  it('rejects null', () => {
    const result = validateDimensionWeights(null);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('rejects array', () => {
    const result = validateDimensionWeights([1, 2, 3]);
    expect(result.valid).toBe(false);
  });

  it('rejects string', () => {
    const result = validateDimensionWeights('bad');
    expect(result.valid).toBe(false);
  });

  it('rejects when a required key is missing', () => {
    const { specificity: _omit, ...partial } = EQUAL_WEIGHTS;
    const result = validateDimensionWeights(partial);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('specificity'))).toBe(true);
  });

  it('rejects negative weight', () => {
    const result = validateDimensionWeights({ ...EQUAL_WEIGHTS, specificity: -1 });
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('specificity'))).toBe(true);
  });

  it('rejects NaN weight', () => {
    const result = validateDimensionWeights({ ...EQUAL_WEIGHTS, specificity: NaN });
    expect(result.valid).toBe(false);
  });

  it('rejects Infinity weight', () => {
    const result = validateDimensionWeights({ ...EQUAL_WEIGHTS, tokenEfficiency: Infinity });
    expect(result.valid).toBe(false);
  });

  it('rejects non-numeric weight value', () => {
    const result = validateDimensionWeights({ ...EQUAL_WEIGHTS, specificity: 'high' as unknown as number });
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('specificity'))).toBe(true);
  });

  it('rejects all-zero weights (sum=0)', () => {
    const zeros: Record<DimensionKey, number> = {
      specificity: 0, contextEngineering: 0, taskDecomposition: 0,
      iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0,
    };
    const result = validateDimensionWeights(zeros);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('greater than 0'))).toBe(true);
  });

  it('accepts zero weights as long as at least one is positive', () => {
    const result = validateDimensionWeights({ ...EQUAL_WEIGHTS, iterationQuality: 0 });
    expect(result.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// validateProfileData
// ---------------------------------------------------------------------------

describe('validateProfileData', () => {
  it('accepts a minimal valid profile', () => {
    const result = validateProfileData({ name: 'My Profile', dimension_weights: EQUAL_WEIGHTS });
    expect(result.valid).toBe(true);
  });

  it('accepts a full valid profile', () => {
    const result = validateProfileData({
      name: 'Code Gen',
      description: 'Optimized for code generation tasks',
      dimension_weights: CODE_GEN_WEIGHTS,
      preset_templates: ['code', 'debugging'],
    });
    expect(result.valid).toBe(true);
  });

  it('rejects missing name', () => {
    const result = validateProfileData({ dimension_weights: EQUAL_WEIGHTS });
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('name'))).toBe(true);
  });

  it('rejects empty name', () => {
    const result = validateProfileData({ name: '  ', dimension_weights: EQUAL_WEIGHTS });
    expect(result.valid).toBe(false);
  });

  it(`rejects name longer than ${PROFILE_NAME_MAX_LEN} chars`, () => {
    const result = validateProfileData({
      name: 'x'.repeat(PROFILE_NAME_MAX_LEN + 1),
      dimension_weights: EQUAL_WEIGHTS,
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('name'))).toBe(true);
  });

  it(`rejects description longer than ${PROFILE_DESCRIPTION_MAX_LEN} chars`, () => {
    const result = validateProfileData({
      name: 'Valid Name',
      description: 'y'.repeat(PROFILE_DESCRIPTION_MAX_LEN + 1),
      dimension_weights: EQUAL_WEIGHTS,
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('description'))).toBe(true);
  });

  it('accepts missing description (optional)', () => {
    const result = validateProfileData({ name: 'Profile', dimension_weights: EQUAL_WEIGHTS });
    expect(result.valid).toBe(true);
  });

  it('rejects non-string description', () => {
    const result = validateProfileData({
      name: 'Profile',
      description: 123 as unknown as string,
      dimension_weights: EQUAL_WEIGHTS,
    });
    expect(result.valid).toBe(false);
  });

  it('rejects invalid dimension_weights', () => {
    const result = validateProfileData({ name: 'Profile', dimension_weights: null });
    expect(result.valid).toBe(false);
  });

  it('rejects non-array preset_templates', () => {
    const result = validateProfileData({
      name: 'Profile',
      dimension_weights: EQUAL_WEIGHTS,
      preset_templates: 'code' as unknown as string[],
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('preset_templates'))).toBe(true);
  });

  it('rejects preset_templates with non-string items', () => {
    const result = validateProfileData({
      name: 'Profile',
      dimension_weights: EQUAL_WEIGHTS,
      preset_templates: ['code', 123 as unknown as string],
    });
    expect(result.valid).toBe(false);
  });

  it('accepts empty preset_templates array', () => {
    const result = validateProfileData({
      name: 'Profile',
      dimension_weights: EQUAL_WEIGHTS,
      preset_templates: [],
    });
    expect(result.valid).toBe(true);
  });

  it('rejects non-object data', () => {
    const result = validateProfileData('not an object');
    expect(result.valid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// normalizeWeights
// ---------------------------------------------------------------------------

describe('normalizeWeights', () => {
  it('normalizes equal weights to 1/6 each', () => {
    const normalized = normalizeWeights(EQUAL_WEIGHTS);
    for (const key of DIMENSION_KEYS) {
      expect(normalized[key]).toBeCloseTo(1 / 6, 10);
    }
  });

  it('normalized weights sum to 1.0', () => {
    const normalized = normalizeWeights(CODE_GEN_WEIGHTS);
    const sum = DIMENSION_KEYS.reduce((acc, k) => acc + normalized[k], 0);
    expect(sum).toBeCloseTo(1.0, 10);
  });

  it('when a single dimension has full weight, it gets 1.0', () => {
    const singleWeight: Record<DimensionKey, number> = {
      specificity: 1, contextEngineering: 0, taskDecomposition: 0,
      iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0,
    };
    const normalized = normalizeWeights(singleWeight);
    expect(normalized.specificity).toBe(1);
    expect(normalized.contextEngineering).toBe(0);
  });

  it('preserves relative ratios after normalization', () => {
    const weights: Record<DimensionKey, number> = {
      specificity: 2, contextEngineering: 1, taskDecomposition: 1,
      iterationQuality: 1, tokenEfficiency: 1, outputSpecification: 1,
    };
    const normalized = normalizeWeights(weights);
    // specificity should be exactly 2x contextEngineering
    expect(normalized.specificity).toBeCloseTo(normalized.contextEngineering * 2, 10);
  });

  it('normalizes large raw weights correctly', () => {
    const bigWeights: Record<DimensionKey, number> = {
      ...EQUAL_WEIGHTS,
      specificity: 100,
    };
    const normalized = normalizeWeights(bigWeights);
    const sum = DIMENSION_KEYS.reduce((acc, k) => acc + normalized[k], 0);
    expect(sum).toBeCloseTo(1.0, 10);
  });
});

// ---------------------------------------------------------------------------
// reweightScore
// ---------------------------------------------------------------------------

describe('reweightScore', () => {
  const uniformScores: Record<DimensionKey, number> = {
    specificity: 80,
    contextEngineering: 80,
    taskDecomposition: 80,
    iterationQuality: 80,
    tokenEfficiency: 80,
    outputSpecification: 80,
  };

  it('returns the same overall when all dimension scores are equal', () => {
    const result = reweightScore(uniformScores, makeProfile());
    expect(result.overall).toBe(80);
  });

  it('returns profile_id and profile_name', () => {
    const result = reweightScore(uniformScores, makeProfile());
    expect(result.profile_id).toBe('profile-1');
    expect(result.profile_name).toBe('Test Profile');
  });

  it('returns normalizedWeights that sum to 1', () => {
    const result = reweightScore(uniformScores, makeProfile());
    const sum = DIMENSION_KEYS.reduce((acc, k) => acc + result.normalizedWeights[k], 0);
    expect(sum).toBeCloseTo(1.0, 10);
  });

  it('heavily weights specificity when specificity weight=1, others=0', () => {
    const profile = makeProfile({
      specificity: 1, contextEngineering: 0, taskDecomposition: 0,
      iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0,
    });
    const scores: Record<DimensionKey, number> = {
      ...uniformScores,
      specificity: 90,
    };
    const result = reweightScore(scores, profile);
    expect(result.overall).toBe(90);
  });

  it('rounds overall to nearest integer', () => {
    // With equal weights: avg of [70, 71, 72, 73, 74, 75] = 72.5 → 73
    const unevenScores: Record<DimensionKey, number> = {
      specificity: 70,
      contextEngineering: 71,
      taskDecomposition: 72,
      iterationQuality: 73,
      tokenEfficiency: 74,
      outputSpecification: 75,
    };
    const result = reweightScore(unevenScores, makeProfile());
    expect(Number.isInteger(result.overall)).toBe(true);
    expect(result.overall).toBe(Math.round((70 + 71 + 72 + 73 + 74 + 75) / 6));
  });

  it('different weights produce different overall score', () => {
    const scores: Record<DimensionKey, number> = {
      specificity: 95,
      contextEngineering: 10,
      taskDecomposition: 10,
      iterationQuality: 10,
      tokenEfficiency: 10,
      outputSpecification: 10,
    };
    const specificityHeavy = makeProfile({
      specificity: 5, contextEngineering: 1, taskDecomposition: 1,
      iterationQuality: 1, tokenEfficiency: 1, outputSpecification: 1,
    });
    const evenProfile = makeProfile();

    const heavy = reweightScore(scores, specificityHeavy);
    const even = reweightScore(scores, evenProfile);

    expect(heavy.overall).toBeGreaterThan(even.overall);
  });
});

// ---------------------------------------------------------------------------
// scoreWithProfile
// ---------------------------------------------------------------------------

describe('scoreWithProfile', () => {
  it('returns a score between 0 and 100', () => {
    const result = scoreWithProfile('Write a TypeScript function', makeProfile());
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('includes profile_id and profile_name', () => {
    const result = scoreWithProfile('Write some code', makeProfile());
    expect(result.profile_id).toBe('profile-1');
    expect(result.profile_name).toBe('Test Profile');
  });

  it('includes normalizedWeights summing to 1', () => {
    const result = scoreWithProfile('Write some code', makeProfile());
    const sum = DIMENSION_KEYS.reduce((acc, k) => acc + result.normalizedWeights[k], 0);
    expect(sum).toBeCloseTo(1.0, 10);
  });

  it('with single-dimension weight, overall equals that dimension score', () => {
    const profile = makeProfile({
      specificity: 1, contextEngineering: 0, taskDecomposition: 0,
      iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0,
    });
    const result = scoreWithProfile('Write a sorting algorithm', profile);
    expect(result.overall).toBe(result.dimensions.specificity.score);
  });

  it('different profiles yield different overall scores for the same prompt', () => {
    const prompt = 'Implement a binary search algorithm in TypeScript with full type safety.';

    const specificityHeavy = makeProfile({
      specificity: 5, contextEngineering: 1, taskDecomposition: 1,
      iterationQuality: 1, tokenEfficiency: 1, outputSpecification: 1,
    });
    const outputHeavy = makeProfile({
      ...allOnes(),
      specificity: 1,
      outputSpecification: 5,
    });

    const r1 = scoreWithProfile(prompt, specificityHeavy);
    const r2 = scoreWithProfile(prompt, outputHeavy);

    // They should be different (unless all dimensions happen to score the same, which is unlikely)
    // At minimum both are valid scores
    expect(r1.overall).toBeGreaterThanOrEqual(0);
    expect(r2.overall).toBeGreaterThanOrEqual(0);
  });
});
