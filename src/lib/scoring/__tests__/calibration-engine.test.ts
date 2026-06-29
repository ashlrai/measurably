import { describe, it, expect } from 'vitest';
import {
  mean,
  median,
  stdDev,
  stdError,
  confidenceInterval95,
  clampScore,
  computeBinStats,
  estimateScoreOffset,
  computePrecisionRecall,
  generateTweakSuggestion,
  computeDimensionCalibration,
  computeCalibrationReport,
  applyCalibrationOffset,
  applyCalibrationsToAllDimensions,
  isValidQualityLabel,
  isValidDimensionKey,
  validateCalibrationSample,
  CURRENT_ANALYZER_VERSION,
  MIN_CONFIDENT_SAMPLES,
  MAX_CONFIDENT_STD_ERROR,
  GOOD_THRESHOLD,
  DIMENSION_KEYS,
  type CalibrationSample,
  type DimensionCalibrationVector,
  type QualityLabel,
} from '../calibration-engine';
import { scorePrompt } from '../engine';
import { DimensionKey } from '../types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSamples(
  n: number,
  label: QualityLabel,
  scoreBase: number,
  jitter = 5,
): Array<{ heuristicScore: number; label: QualityLabel }> {
  return Array.from({ length: n }, (_, i) => ({
    heuristicScore: Math.min(100, Math.max(0, scoreBase + (i % jitter) - Math.floor(jitter / 2))),
    label,
  }));
}

function makeCalibrationSample(
  rawPrompt: string,
  labels: Partial<Record<DimensionKey, QualityLabel>>,
): CalibrationSample {
  return {
    rawPrompt,
    heuristicScores: {},
    userLabels: labels,
  };
}

// ---------------------------------------------------------------------------
// 1. Statistical utility functions
// ---------------------------------------------------------------------------

describe('mean()', () => {
  it('returns 0 for empty array', () => {
    expect(mean([])).toBe(0);
  });

  it('computes correct mean for integers', () => {
    expect(mean([10, 20, 30])).toBe(20);
  });

  it('computes correct mean for floats', () => {
    expect(mean([1.5, 2.5, 3.0])).toBeCloseTo(2.333, 2);
  });

  it('returns single value for length-1 array', () => {
    expect(mean([42])).toBe(42);
  });
});

describe('median()', () => {
  it('returns 0 for empty array', () => {
    expect(median([])).toBe(0);
  });

  it('returns middle value for odd-length array', () => {
    expect(median([1, 3, 5])).toBe(3);
  });

  it('returns average of two middle values for even-length array', () => {
    expect(median([10, 20, 30, 40])).toBe(25);
  });

  it('does not mutate input array', () => {
    const arr = [50, 10, 90];
    median(arr);
    expect(arr).toEqual([50, 10, 90]);
  });
});

describe('stdDev()', () => {
  it('returns 0 for empty array', () => {
    expect(stdDev([])).toBe(0);
  });

  it('returns 0 for single-element array', () => {
    expect(stdDev([42])).toBe(0);
  });

  it('computes population std dev correctly', () => {
    // Dataset: [2, 4, 4, 4, 5, 5, 7, 9] → mean=5, variance=4, stdDev=2
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2, 5);
  });

  it('returns 0 for zero-variance data', () => {
    expect(stdDev([7, 7, 7, 7])).toBe(0);
  });
});

describe('stdError()', () => {
  it('returns 0 for empty array', () => {
    expect(stdError([])).toBe(0);
  });

  it('returns 0 for single-element array', () => {
    expect(stdError([5])).toBe(0);
  });

  it('equals std_dev / sqrt(n)', () => {
    const values = [10, 20, 30, 40, 50];
    const sd = stdDev(values);
    expect(stdError(values)).toBeCloseTo(sd / Math.sqrt(values.length), 10);
  });
});

describe('confidenceInterval95()', () => {
  it('returns {lower: 0, upper: 0} for empty array', () => {
    const ci = confidenceInterval95([]);
    expect(ci.lower).toBe(0);
    expect(ci.upper).toBe(0);
  });

  it('lower is less than or equal to upper', () => {
    const ci = confidenceInterval95([10, 20, 30, 40]);
    expect(ci.lower).toBeLessThanOrEqual(ci.upper);
  });

  it('interval contains the mean', () => {
    const values = [10, 20, 30, 40, 50];
    const m = mean(values);
    const ci = confidenceInterval95(values);
    expect(ci.lower).toBeLessThanOrEqual(m);
    expect(ci.upper).toBeGreaterThanOrEqual(m);
  });

  it('collapses for zero-variance data', () => {
    const ci = confidenceInterval95([5, 5, 5, 5]);
    expect(ci.lower).toBe(ci.upper);
  });
});

describe('clampScore()', () => {
  it('clamps below 0 to 0', () => {
    expect(clampScore(-10)).toBe(0);
  });

  it('clamps above 100 to 100', () => {
    expect(clampScore(150)).toBe(100);
  });

  it('rounds fractional values', () => {
    expect(clampScore(72.6)).toBe(73);
  });

  it('passes through values in range unchanged (after rounding)', () => {
    expect(clampScore(50)).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// 2. computeBinStats()
// ---------------------------------------------------------------------------

describe('computeBinStats()', () => {
  it('returns null for empty array (zero-variance edge case)', () => {
    expect(computeBinStats([])).toBeNull();
  });

  it('returns correct stats for a single value', () => {
    const stats = computeBinStats([75]);
    expect(stats).not.toBeNull();
    expect(stats!.mean).toBe(75);
    expect(stats!.median).toBe(75);
    expect(stats!.stdDev).toBe(0);
    expect(stats!.count).toBe(1);
    expect(stats!.min).toBe(75);
    expect(stats!.max).toBe(75);
  });

  it('computes correct stats for multiple values', () => {
    const stats = computeBinStats([60, 70, 80]);
    expect(stats).not.toBeNull();
    expect(stats!.mean).toBeCloseTo(70, 1);
    expect(stats!.median).toBe(70);
    expect(stats!.count).toBe(3);
    expect(stats!.min).toBe(60);
    expect(stats!.max).toBe(80);
  });
});

// ---------------------------------------------------------------------------
// 3. estimateScoreOffset()
// ---------------------------------------------------------------------------

describe('estimateScoreOffset()', () => {
  it('returns zero offset for empty inputs', () => {
    const { offset } = estimateScoreOffset([], []);
    expect(offset).toBe(0);
  });

  it('returns zero offset when scores match label midpoints exactly', () => {
    // LABEL_MIDPOINTS: poor=12.5, fair=37.5, good=62.5, excellent=87.5
    const { offset } = estimateScoreOffset([62.5, 62.5], ['good', 'good']);
    expect(offset).toBeCloseTo(0, 1);
  });

  it('returns positive offset when heuristic under-scores (labels say good but scores are low)', () => {
    // Heuristic scores 30 but user says good → expected 62.5 → offset ≈ +32.5
    const { offset } = estimateScoreOffset([30, 30, 30], ['good', 'good', 'good']);
    expect(offset).toBeGreaterThan(0);
  });

  it('returns negative offset when heuristic over-scores', () => {
    // Heuristic scores 90 but user says poor → expected 12.5 → offset ≈ -77.5 → clamped to -50
    const { offset } = estimateScoreOffset([90, 90, 90], ['poor', 'poor', 'poor']);
    expect(offset).toBeLessThan(0);
  });

  it('clamps extreme offsets to [-50, +50]', () => {
    const { offset } = estimateScoreOffset([95, 95, 95], ['poor', 'poor', 'poor']);
    expect(offset).toBeGreaterThanOrEqual(-50);
    expect(offset).toBeLessThanOrEqual(50);
  });

  it('returns 0 offset when lengths mismatch', () => {
    const { offset } = estimateScoreOffset([50, 60], ['good']);
    expect(offset).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. computePrecisionRecall()
// ---------------------------------------------------------------------------

describe('computePrecisionRecall()', () => {
  it('returns null precision and recall for empty arrays', () => {
    const { precision, recall } = computePrecisionRecall([], []);
    expect(precision).toBeNull();
    expect(recall).toBeNull();
  });

  it('returns perfect precision and recall when heuristic perfectly predicts good/excellent', () => {
    // All samples labeled good/excellent have score >= 70, none of the poor/fair do
    const scores = [80, 85, 20, 25];
    const labels: QualityLabel[] = ['good', 'excellent', 'poor', 'fair'];
    const { precision, recall } = computePrecisionRecall(scores, labels);
    expect(precision).toBe(1.0);
    expect(recall).toBe(1.0);
  });

  it('returns 0 recall when high-score prompts are all labeled poor/fair', () => {
    // Heuristic says good (score ≥ 70) but user says poor — all FP, zero TP
    const scores = [80, 85, 90];
    const labels: QualityLabel[] = ['poor', 'fair', 'poor'];
    const { recall } = computePrecisionRecall(scores, labels);
    // No TP, so recall = 0 / (0 + 0) = null (no positive labels at all)
    expect(recall).toBeNull();
  });

  it('handles case where there are no high-scoring samples', () => {
    // All scores below threshold
    const scores = [30, 40, 50];
    const labels: QualityLabel[] = ['poor', 'fair', 'poor'];
    const { precision, recall } = computePrecisionRecall(scores, labels);
    // No predicted positives → precision null
    expect(precision).toBeNull();
  });

  it('values are between 0 and 1', () => {
    const scores = [80, 30, 75, 20, 50];
    const labels: QualityLabel[] = ['good', 'poor', 'excellent', 'fair', 'fair'];
    const { precision, recall } = computePrecisionRecall(scores, labels);
    if (precision !== null) {
      expect(precision).toBeGreaterThanOrEqual(0);
      expect(precision).toBeLessThanOrEqual(1);
    }
    if (recall !== null) {
      expect(recall).toBeGreaterThanOrEqual(0);
      expect(recall).toBeLessThanOrEqual(1);
    }
  });
});

// ---------------------------------------------------------------------------
// 5. computeDimensionCalibration()
// ---------------------------------------------------------------------------

describe('computeDimensionCalibration()', () => {
  it('returns a vector with zero offset for empty samples', () => {
    const vec = computeDimensionCalibration('specificity', []);
    expect(vec.sampleCount).toBe(0);
    expect(vec.scoreOffset).toBe(0);
    expect(vec.isConfident).toBe(false);
  });

  it('returns not-confident when below MIN_CONFIDENT_SAMPLES', () => {
    const samples = makeSamples(5, 'good', 65);
    const vec = computeDimensionCalibration('specificity', samples);
    expect(vec.sampleCount).toBe(5);
    expect(vec.isConfident).toBe(false);
  });

  it('returns confident when >= MIN_CONFIDENT_SAMPLES and low std error', () => {
    // Very consistent data → low std error
    const samples = makeSamples(15, 'good', 50, 2);
    const vec = computeDimensionCalibration('specificity', samples);
    expect(vec.sampleCount).toBe(15);
    // offset = 62.5 - 50 = 12.5, stdError should be low with consistent data
    expect(vec.isConfident).toBe(true);
  });

  it('histogram bins are populated correctly', () => {
    const samples = [
      ...makeSamples(3, 'poor', 15),
      ...makeSamples(4, 'fair', 40),
      ...makeSamples(5, 'good', 65),
      ...makeSamples(2, 'excellent', 88),
    ];
    const vec = computeDimensionCalibration('specificity', samples);
    expect(vec.histogram.poor).toHaveLength(3);
    expect(vec.histogram.fair).toHaveLength(4);
    expect(vec.histogram.good).toHaveLength(5);
    expect(vec.histogram.excellent).toHaveLength(2);
  });

  it('bin stats are null for empty bins', () => {
    // Only provide 'good' samples
    const samples = makeSamples(5, 'good', 65);
    const vec = computeDimensionCalibration('specificity', samples);
    expect(vec.binStats.poor).toBeNull();
    expect(vec.binStats.fair).toBeNull();
    expect(vec.binStats.good).not.toBeNull();
    expect(vec.binStats.excellent).toBeNull();
  });

  it('confidence interval lower <= upper', () => {
    const samples = makeSamples(12, 'fair', 45);
    const vec = computeDimensionCalibration('contextEngineering', samples);
    expect(vec.confidenceInterval.lower).toBeLessThanOrEqual(vec.confidenceInterval.upper);
  });

  it('z-score mean and std dev are computed', () => {
    const samples = makeSamples(10, 'good', 60);
    const vec = computeDimensionCalibration('taskDecomposition', samples);
    expect(vec.zScoreMean).toBeGreaterThan(0);
    // stdDev for constant or near-constant data is 0 or very small
    expect(vec.zScoreStdDev).toBeGreaterThanOrEqual(0);
  });

  it('analyzer version is preserved in the vector', () => {
    const vec = computeDimensionCalibration('specificity', [], '2.0.0');
    expect(vec.analyzerVersion).toBe('2.0.0');
  });

  it('dimension key is preserved in the vector', () => {
    const vec = computeDimensionCalibration('tokenEfficiency', []);
    expect(vec.dimension).toBe('tokenEfficiency');
  });

  it('precision and recall are null when no data', () => {
    const vec = computeDimensionCalibration('outputSpecification', []);
    expect(vec.precisionAtGood).toBeNull();
    expect(vec.recallAtGood).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. computeCalibrationReport()
// ---------------------------------------------------------------------------

describe('computeCalibrationReport()', () => {
  it('returns a report with all 6 dimensions', () => {
    const samples: CalibrationSample[] = [
      makeCalibrationSample('Write a function', { specificity: 'fair' }),
    ];
    // Score it first (mimicking the API)
    for (const s of samples) {
      const scored = scorePrompt(s.rawPrompt);
      for (const dim of DIMENSION_KEYS) {
        s.heuristicScores[dim] = scored.dimensions[dim].score;
      }
    }
    const report = computeCalibrationReport(samples);
    expect(Object.keys(report.dimensions)).toEqual(DIMENSION_KEYS);
  });

  it('totalSamples matches input length', () => {
    const samples: CalibrationSample[] = Array.from({ length: 5 }, (_, i) =>
      makeCalibrationSample(`prompt ${i}`, { specificity: 'good' }),
    );
    for (const s of samples) {
      s.heuristicScores.specificity = 65;
    }
    const report = computeCalibrationReport(samples);
    expect(report.totalSamples).toBe(5);
  });

  it('generatedAt is a recent timestamp', () => {
    const before = Date.now();
    const report = computeCalibrationReport([]);
    const after = Date.now();
    expect(report.generatedAt).toBeGreaterThanOrEqual(before);
    expect(report.generatedAt).toBeLessThanOrEqual(after);
  });

  it('analyzerVersion defaults to CURRENT_ANALYZER_VERSION', () => {
    const report = computeCalibrationReport([]);
    expect(report.analyzerVersion).toBe(CURRENT_ANALYZER_VERSION);
  });

  it('accepts custom analyzerVersion', () => {
    const report = computeCalibrationReport([], '3.0.0');
    expect(report.analyzerVersion).toBe('3.0.0');
  });

  it('overallAccuracy is null when no dimension has enough data', () => {
    const report = computeCalibrationReport([]);
    expect(report.overallAccuracy).toBeNull();
  });

  it('compressionWarnings is an array', () => {
    const report = computeCalibrationReport([]);
    expect(Array.isArray(report.compressionWarnings)).toBe(true);
  });

  it('detects score compression when good and poor means are close', () => {
    // Construct samples where good/poor means are within 10 points
    const samples: CalibrationSample[] = [
      ...Array.from({ length: 8 }, () =>
        makeCalibrationSample('test', { specificity: 'good' }),
      ),
      ...Array.from({ length: 8 }, () =>
        makeCalibrationSample('test', { specificity: 'poor' }),
      ),
    ];
    // Give good and poor samples nearly identical heuristic scores
    for (let i = 0; i < 8; i++) {
      samples[i].heuristicScores.specificity = 52; // "good" labeled but score 52
    }
    for (let i = 8; i < 16; i++) {
      samples[i].heuristicScores.specificity = 48; // "poor" labeled but score 48
    }
    const report = computeCalibrationReport(samples);
    const hasSpecificityWarning = report.compressionWarnings.some((w) =>
      w.includes('specificity'),
    );
    expect(hasSpecificityWarning).toBe(true);
  });

  it('overallAccuracy is between 0 and 1 when computable', () => {
    const samples: CalibrationSample[] = [
      ...Array.from({ length: 10 }, () => makeCalibrationSample('good prompt', {
        specificity: 'good',
        tokenEfficiency: 'excellent',
      })),
      ...Array.from({ length: 10 }, () => makeCalibrationSample('bad prompt', {
        specificity: 'poor',
        tokenEfficiency: 'fair',
      })),
    ];
    for (const s of samples) {
      const scored = scorePrompt(s.rawPrompt);
      for (const dim of DIMENSION_KEYS) {
        s.heuristicScores[dim] = scored.dimensions[dim].score;
      }
    }
    const report = computeCalibrationReport(samples);
    if (report.overallAccuracy !== null) {
      expect(report.overallAccuracy).toBeGreaterThanOrEqual(0);
      expect(report.overallAccuracy).toBeLessThanOrEqual(1);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. applyCalibrationOffset()
// ---------------------------------------------------------------------------

describe('applyCalibrationOffset()', () => {
  function makeVector(
    offset: number,
    isConfident: boolean,
    dim: DimensionKey = 'specificity',
  ): DimensionCalibrationVector {
    return {
      dimension: dim,
      analyzerVersion: CURRENT_ANALYZER_VERSION,
      sampleCount: isConfident ? MIN_CONFIDENT_SAMPLES : 5,
      histogram: { poor: [], fair: [], good: [], excellent: [] },
      binStats: { poor: null, fair: null, good: null, excellent: null },
      scoreOffset: offset,
      offsetStdError: isConfident ? 5 : 20,
      confidenceInterval: { lower: offset - 5, upper: offset + 5 },
      zScoreMean: 50,
      zScoreStdDev: 15,
      precisionAtGood: null,
      recallAtGood: null,
      suggestedTweak: null,
      isConfident,
    };
  }

  it('returns raw score unchanged when vector is null', () => {
    const result = applyCalibrationOffset(50, null);
    expect(result.calibratedScore).toBe(50);
    expect(result.wasCalibrated).toBe(false);
  });

  it('returns raw score unchanged when vector is not confident', () => {
    const vec = makeVector(15, false);
    const result = applyCalibrationOffset(50, vec);
    expect(result.calibratedScore).toBe(50);
    expect(result.wasCalibrated).toBe(false);
  });

  it('applies positive offset when confident', () => {
    const vec = makeVector(8, true);
    const result = applyCalibrationOffset(60, vec);
    expect(result.calibratedScore).toBe(68);
    expect(result.wasCalibrated).toBe(true);
    expect(result.offset).toBe(8);
  });

  it('applies negative offset when confident', () => {
    const vec = makeVector(-12, true);
    const result = applyCalibrationOffset(80, vec);
    expect(result.calibratedScore).toBe(68);
    expect(result.wasCalibrated).toBe(true);
  });

  it('clamps calibrated score to 0', () => {
    const vec = makeVector(-50, true);
    const result = applyCalibrationOffset(10, vec);
    expect(result.calibratedScore).toBe(0);
  });

  it('clamps calibrated score to 100', () => {
    const vec = makeVector(50, true);
    const result = applyCalibrationOffset(90, vec);
    expect(result.calibratedScore).toBe(100);
  });

  it('does not calibrate when offset is 0 even if confident', () => {
    const vec = makeVector(0, true);
    const result = applyCalibrationOffset(55, vec);
    expect(result.wasCalibrated).toBe(false);
  });

  it('preserves rawScore in result', () => {
    const vec = makeVector(10, true);
    const result = applyCalibrationOffset(55, vec);
    expect(result.rawScore).toBe(55);
  });
});

// ---------------------------------------------------------------------------
// 8. applyCalibrationsToAllDimensions()
// ---------------------------------------------------------------------------

describe('applyCalibrationsToAllDimensions()', () => {
  function makeConfidentVector(dim: DimensionKey, offset: number): DimensionCalibrationVector {
    return {
      dimension: dim,
      analyzerVersion: CURRENT_ANALYZER_VERSION,
      sampleCount: MIN_CONFIDENT_SAMPLES,
      histogram: { poor: [], fair: [], good: [], excellent: [] },
      binStats: { poor: null, fair: null, good: null, excellent: null },
      scoreOffset: offset,
      offsetStdError: 5,
      confidenceInterval: { lower: offset - 5, upper: offset + 5 },
      zScoreMean: 50,
      zScoreStdDev: 15,
      precisionAtGood: null,
      recallAtGood: null,
      suggestedTweak: null,
      isConfident: true,
    };
  }

  it('returns results for all 6 dimensions', () => {
    const rawScores: Record<DimensionKey, number> = {
      specificity: 50,
      contextEngineering: 60,
      taskDecomposition: 40,
      iterationQuality: 55,
      tokenEfficiency: 70,
      outputSpecification: 45,
    };
    const result = applyCalibrationsToAllDimensions(rawScores, {});
    expect(Object.keys(result)).toEqual(DIMENSION_KEYS);
  });

  it('applies calibration only to dimensions with calibration vectors', () => {
    const rawScores: Record<DimensionKey, number> = {
      specificity: 50,
      contextEngineering: 60,
      taskDecomposition: 40,
      iterationQuality: 55,
      tokenEfficiency: 70,
      outputSpecification: 45,
    };
    const calibrations = {
      specificity: makeConfidentVector('specificity', 10),
    };
    const result = applyCalibrationsToAllDimensions(rawScores, calibrations);
    expect(result.specificity.wasCalibrated).toBe(true);
    expect(result.contextEngineering.wasCalibrated).toBe(false);
  });

  it('null calibration vector skips calibration for that dimension', () => {
    const rawScores: Record<DimensionKey, number> = {
      specificity: 50,
      contextEngineering: 60,
      taskDecomposition: 40,
      iterationQuality: 55,
      tokenEfficiency: 70,
      outputSpecification: 45,
    };
    const result = applyCalibrationsToAllDimensions(rawScores, { specificity: null });
    expect(result.specificity.wasCalibrated).toBe(false);
    expect(result.specificity.calibratedScore).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// 9. scorePrompt() with calibration (engine integration)
// ---------------------------------------------------------------------------

describe('scorePrompt() with calibration offsets', () => {
  function makeConfidentVector(dim: DimensionKey, offset: number): DimensionCalibrationVector {
    return {
      dimension: dim,
      analyzerVersion: CURRENT_ANALYZER_VERSION,
      sampleCount: MIN_CONFIDENT_SAMPLES,
      histogram: { poor: [], fair: [], good: [], excellent: [] },
      binStats: { poor: null, fair: null, good: null, excellent: null },
      scoreOffset: offset,
      offsetStdError: 5,
      confidenceInterval: { lower: offset - 5, upper: offset + 5 },
      zScoreMean: 50,
      zScoreStdDev: 15,
      precisionAtGood: null,
      recallAtGood: null,
      suggestedTweak: null,
      isConfident: true,
    };
  }

  it('produces the same result without calibrations config', () => {
    const prompt = 'Write a TypeScript function that sorts an array.';
    const base = scorePrompt(prompt);
    const withEmpty = scorePrompt(prompt, {});
    expect(base.overall).toBe(withEmpty.overall);
  });

  it('increases a dimension score when applying a positive confident offset', () => {
    const prompt = 'Write a function';
    const base = scorePrompt(prompt);
    const specificityBase = base.dimensions.specificity.score;

    const calibrated = scorePrompt(prompt, {
      calibrations: {
        specificity: makeConfidentVector('specificity', 20),
      },
    });
    const specificityCalibrated = calibrated.dimensions.specificity.score;
    expect(specificityCalibrated).toBeGreaterThan(specificityBase);
    expect(specificityCalibrated).toBe(Math.min(100, specificityBase + 20));
  });

  it('decreases a dimension score when applying a negative confident offset', () => {
    const prompt = 'Implement a rate limiter using Redis with ioredis, 100 req/15min per IP.';
    const base = scorePrompt(prompt);
    const specificityBase = base.dimensions.specificity.score;

    const calibrated = scorePrompt(prompt, {
      calibrations: {
        specificity: makeConfidentVector('specificity', -15),
      },
    });
    expect(calibrated.dimensions.specificity.score).toBeLessThan(specificityBase);
  });

  it('does not apply calibration when vector is not confident', () => {
    const prompt = 'Write a function';
    const base = scorePrompt(prompt);

    const notConfidentVec: DimensionCalibrationVector = {
      dimension: 'specificity',
      analyzerVersion: CURRENT_ANALYZER_VERSION,
      sampleCount: 3,
      histogram: { poor: [], fair: [], good: [], excellent: [] },
      binStats: { poor: null, fair: null, good: null, excellent: null },
      scoreOffset: 25,
      offsetStdError: 20,
      confidenceInterval: { lower: 5, upper: 45 },
      zScoreMean: 50,
      zScoreStdDev: 15,
      precisionAtGood: null,
      recallAtGood: null,
      suggestedTweak: null,
      isConfident: false,
    };

    const result = scorePrompt(prompt, { calibrations: { specificity: notConfidentVec } });
    expect(result.dimensions.specificity.score).toBe(base.dimensions.specificity.score);
  });

  it('calibrated overall score stays in [0, 100]', () => {
    const prompt = 'x';
    const result = scorePrompt(prompt, {
      calibrations: {
        specificity: makeConfidentVector('specificity', 50),
        contextEngineering: makeConfidentVector('contextEngineering', 50),
        taskDecomposition: makeConfidentVector('taskDecomposition', 50),
        iterationQuality: makeConfidentVector('iterationQuality', 50),
        tokenEfficiency: makeConfidentVector('tokenEfficiency', 50),
        outputSpecification: makeConfidentVector('outputSpecification', 50),
      },
    });
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('version migration: new users accumulate personalized calibration; old/anonymous get uncalibrated result', () => {
    const prompt = 'Explain how React hooks work.';
    // Simulate anonymous user (no calibration)
    const anonymousResult = scorePrompt(prompt);

    // Simulate a user with accumulated personalized calibration
    const personalizedResult = scorePrompt(prompt, {
      calibrations: {
        specificity: makeConfidentVector('specificity', 10),
        contextEngineering: makeConfidentVector('contextEngineering', 8),
      },
    });

    // Personalized user should see different scores for calibrated dimensions
    expect(personalizedResult.dimensions.specificity.score).not.toBe(
      anonymousResult.dimensions.specificity.score,
    );
    // Non-calibrated dimensions are identical
    expect(personalizedResult.dimensions.taskDecomposition.score).toBe(
      anonymousResult.dimensions.taskDecomposition.score,
    );
  });
});

// ---------------------------------------------------------------------------
// 10. Validation helpers
// ---------------------------------------------------------------------------

describe('isValidQualityLabel()', () => {
  it('accepts valid labels', () => {
    expect(isValidQualityLabel('poor')).toBe(true);
    expect(isValidQualityLabel('fair')).toBe(true);
    expect(isValidQualityLabel('good')).toBe(true);
    expect(isValidQualityLabel('excellent')).toBe(true);
  });

  it('rejects invalid labels', () => {
    expect(isValidQualityLabel('great')).toBe(false);
    expect(isValidQualityLabel('')).toBe(false);
    expect(isValidQualityLabel(42)).toBe(false);
    expect(isValidQualityLabel(null)).toBe(false);
  });
});

describe('isValidDimensionKey()', () => {
  it('accepts all valid dimension keys', () => {
    for (const dim of DIMENSION_KEYS) {
      expect(isValidDimensionKey(dim)).toBe(true);
    }
  });

  it('rejects unknown keys', () => {
    expect(isValidDimensionKey('fluency')).toBe(false);
    expect(isValidDimensionKey('')).toBe(false);
    expect(isValidDimensionKey(null)).toBe(false);
  });
});

describe('validateCalibrationSample()', () => {
  it('rejects non-object input', () => {
    const { error } = validateCalibrationSample('hello');
    expect(error).toBeTruthy();
  });

  it('rejects missing raw_prompt', () => {
    const { error } = validateCalibrationSample({ user_labels: { specificity: 'good' } });
    expect(error).toMatch(/raw_prompt/);
  });

  it('rejects empty raw_prompt', () => {
    const { error } = validateCalibrationSample({ raw_prompt: '   ', user_labels: { specificity: 'good' } });
    expect(error).toMatch(/raw_prompt/);
  });

  it('rejects raw_prompt exceeding 10,000 characters', () => {
    const { error } = validateCalibrationSample({
      raw_prompt: 'a'.repeat(10001),
      user_labels: { specificity: 'good' },
    });
    expect(error).toMatch(/10,000/);
  });

  it('rejects invalid user_labels type', () => {
    const { error } = validateCalibrationSample({ raw_prompt: 'hello', user_labels: 'good' });
    expect(error).toMatch(/user_labels/);
  });

  it('rejects empty user_labels object', () => {
    const { error } = validateCalibrationSample({ raw_prompt: 'hello', user_labels: {} });
    expect(error).toMatch(/at least one/i);
  });

  it('rejects unknown dimension key in user_labels', () => {
    const { error } = validateCalibrationSample({
      raw_prompt: 'hello',
      user_labels: { unknownDim: 'good' },
    });
    expect(error).toMatch(/Unknown dimension/);
  });

  it('rejects invalid quality label value', () => {
    const { error } = validateCalibrationSample({
      raw_prompt: 'hello',
      user_labels: { specificity: 'amazing' },
    });
    expect(error).toMatch(/Invalid quality label/);
  });

  it('accepts valid minimal sample', () => {
    const { sample, error } = validateCalibrationSample({
      raw_prompt: 'Write a TypeScript function',
      user_labels: { specificity: 'good' },
    });
    expect(error).toBeNull();
    expect(sample).not.toBeNull();
    expect(sample!.rawPrompt).toBe('Write a TypeScript function');
    expect(sample!.userLabels.specificity).toBe('good');
  });

  it('accepts multi-dimension labels', () => {
    const { sample, error } = validateCalibrationSample({
      raw_prompt: 'I am building a Next.js app. Implement rate limiting.',
      user_labels: {
        specificity: 'good',
        contextEngineering: 'fair',
        outputSpecification: 'poor',
      },
    });
    expect(error).toBeNull();
    expect(Object.keys(sample!.userLabels)).toHaveLength(3);
  });

  it('uses default analyzer version when not provided', () => {
    const { sample } = validateCalibrationSample({
      raw_prompt: 'test',
      user_labels: { specificity: 'fair' },
    });
    expect(sample!.analyzerVersion).toBe(CURRENT_ANALYZER_VERSION);
  });

  it('uses custom analyzer version when provided', () => {
    const { sample } = validateCalibrationSample({
      raw_prompt: 'test',
      user_labels: { specificity: 'fair' },
      analyzer_version: '2.5.0',
    });
    expect(sample!.analyzerVersion).toBe('2.5.0');
  });
});

// ---------------------------------------------------------------------------
// 11. Constants
// ---------------------------------------------------------------------------

describe('calibration engine constants', () => {
  it('CURRENT_ANALYZER_VERSION is a non-empty string', () => {
    expect(typeof CURRENT_ANALYZER_VERSION).toBe('string');
    expect(CURRENT_ANALYZER_VERSION.length).toBeGreaterThan(0);
  });

  it('MIN_CONFIDENT_SAMPLES is a positive integer', () => {
    expect(typeof MIN_CONFIDENT_SAMPLES).toBe('number');
    expect(MIN_CONFIDENT_SAMPLES).toBeGreaterThan(0);
    expect(Number.isInteger(MIN_CONFIDENT_SAMPLES)).toBe(true);
  });

  it('MAX_CONFIDENT_STD_ERROR is a positive number', () => {
    expect(MAX_CONFIDENT_STD_ERROR).toBeGreaterThan(0);
  });

  it('GOOD_THRESHOLD is 70', () => {
    expect(GOOD_THRESHOLD).toBe(70);
  });

  it('DIMENSION_KEYS contains all 6 dimensions', () => {
    expect(DIMENSION_KEYS).toHaveLength(6);
    expect(DIMENSION_KEYS).toContain('specificity');
    expect(DIMENSION_KEYS).toContain('contextEngineering');
    expect(DIMENSION_KEYS).toContain('taskDecomposition');
    expect(DIMENSION_KEYS).toContain('iterationQuality');
    expect(DIMENSION_KEYS).toContain('tokenEfficiency');
    expect(DIMENSION_KEYS).toContain('outputSpecification');
  });
});

// ---------------------------------------------------------------------------
// 12. generateTweakSuggestion()
// ---------------------------------------------------------------------------

describe('generateTweakSuggestion()', () => {
  const emptyBinStats = { poor: null, fair: null, good: null, excellent: null };

  it('returns null for small offset (< 5)', () => {
    const result = generateTweakSuggestion('specificity', 3, emptyBinStats);
    expect(result).toBeNull();
  });

  it('returns a string for significant positive offset', () => {
    const result = generateTweakSuggestion('specificity', 15, emptyBinStats);
    expect(typeof result).toBe('string');
    expect(result!.length).toBeGreaterThan(0);
  });

  it('returns a string for significant negative offset', () => {
    const result = generateTweakSuggestion('tokenEfficiency', -20, emptyBinStats);
    expect(typeof result).toBe('string');
  });

  it('includes compression warning when good/poor means are close', () => {
    const binStats = {
      poor: { mean: 45, median: 45, stdDev: 5, count: 5, min: 40, max: 50 },
      fair: null,
      good: { mean: 52, median: 52, stdDev: 5, count: 5, min: 47, max: 57 },
      excellent: null,
    };
    const result = generateTweakSuggestion('specificity', 10, binStats);
    expect(result).toMatch(/compression/i);
  });

  it('handles unknown dimension gracefully', () => {
    const result = generateTweakSuggestion('iterationQuality', 10, emptyBinStats);
    expect(typeof result).toBe('string');
  });
});

// ---------------------------------------------------------------------------
// 13. Empirical distribution fit tests
// ---------------------------------------------------------------------------

describe('empirical distribution fit', () => {
  it('well-calibrated analyzer produces near-zero offset', () => {
    // Simulate data where heuristic scores align well with quality labels
    // poor ≈ 12.5, fair ≈ 37.5, good ≈ 62.5, excellent ≈ 87.5
    const samples = [
      ...makeSamples(10, 'poor', 13, 3),
      ...makeSamples(10, 'fair', 38, 3),
      ...makeSamples(10, 'good', 63, 3),
      ...makeSamples(10, 'excellent', 88, 3),
    ];
    const vec = computeDimensionCalibration('specificity', samples);
    // Offset should be close to 0 (within ±10) for well-calibrated data
    expect(Math.abs(vec.scoreOffset)).toBeLessThan(10);
  });

  it('under-scoring analyzer produces positive offset', () => {
    // Heuristic systematically gives 20 points less than expected
    const samples = [
      ...makeSamples(10, 'poor', 13 - 20, 3),   // should score ~12.5 but scores -7 → clamped to 0
      ...makeSamples(10, 'fair', 38 - 20, 3),
      ...makeSamples(10, 'good', 63 - 20, 3),
      ...makeSamples(10, 'excellent', 88 - 20, 3),
    ];
    const vec = computeDimensionCalibration('specificity', samples);
    expect(vec.scoreOffset).toBeGreaterThan(0);
  });

  it('over-scoring analyzer produces negative offset', () => {
    // Heuristic systematically gives 20 points more than expected
    const samples = [
      ...makeSamples(10, 'poor', 13 + 20, 3),
      ...makeSamples(10, 'fair', 38 + 20, 3),
      ...makeSamples(10, 'good', 63 + 20, 3),
      ...makeSamples(10, 'excellent', 88 + 20, 3),
    ];
    const vec = computeDimensionCalibration('specificity', samples);
    expect(vec.scoreOffset).toBeLessThan(0);
  });
});
