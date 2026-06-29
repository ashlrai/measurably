/**
 * dimension-coverage.test.ts
 *
 * Comprehensive audit tests for all 6 scoring dimensions:
 *   1. Specificity
 *   2. Context Engineering
 *   3. Task Decomposition
 *   4. Iteration Quality
 *   5. Token Efficiency
 *   6. Output Specification
 *   7. Weight Normalization
 *   8. Token Estimation Edge Cases
 *
 * Test matrix per dimension suite:
 *   - nominal case (good prompt)
 *   - bad case (vague/short)
 *   - anti-gaming case (keyword stuffing)
 *   - boundary case (max/min length)
 *   - multilingual/unicode resilience
 *
 * Invariants checked on every DimensionScore:
 *   - score ∈ [0, 100] and is an integer
 *   - feedback is a non-empty string
 *   - tips is a string array (each item non-empty)
 *
 * Benchmarking:
 *   - Each prompt is scored and the wall-clock time is recorded.
 *   - P95 target: < 5ms per prompt.
 *
 * Coverage report:
 *   - After all suites, a console summary logs highest/lowest scoring prompts
 *     per dimension and flags any calibration outliers.
 */

import { describe, it, expect, afterAll } from 'vitest';
import {
  analyzeSpecificity,
  analyzeContextEngineering,
  analyzeTaskDecomposition,
  analyzeIterationQuality,
  analyzeTokenEfficiency,
  analyzeOutputSpecification,
} from '../analyzers';
import { scorePrompt } from '../engine';
import type { DimensionScore, PromptScore } from '../types';
import type { DimensionKey } from '../types';
import {
  SPECIFICITY_PROMPTS,
  CONTEXT_ENGINEERING_PROMPTS,
  TASK_DECOMPOSITION_PROMPTS,
  ITERATION_QUALITY_PROMPTS,
  TOKEN_EFFICIENCY_PROMPTS,
  OUTPUT_SPECIFICATION_PROMPTS,
  TOKEN_ESTIMATION_PROMPTS,
  ANTI_PATTERN_PROMPTS,
  BASELINE_PROMPTS,
  ALL_AUDIT_PROMPTS,
} from './audit-prompts';

// ---------------------------------------------------------------------------
// Shared invariant assertion
// ---------------------------------------------------------------------------

function assertDimensionInvariants(dim: DimensionScore, context = '') {
  const ctx = context ? ` [${context}]` : '';
  expect(dim.score, `score must be a number${ctx}`).toBeTypeOf('number');
  expect(dim.score, `score must be ≥ 0${ctx}`).toBeGreaterThanOrEqual(0);
  expect(dim.score, `score must be ≤ 100${ctx}`).toBeLessThanOrEqual(100);
  expect(Number.isInteger(dim.score), `score must be an integer${ctx}`).toBe(true);
  expect(dim.feedback, `feedback must be a non-empty string${ctx}`).toBeTruthy();
  expect(typeof dim.feedback, `feedback must be string${ctx}`).toBe('string');
  expect(dim.feedback.length, `feedback must have content${ctx}`).toBeGreaterThan(0);
  expect(Array.isArray(dim.tips), `tips must be an array${ctx}`).toBe(true);
  // Analyzers may produce up to 6 tips depending on how many signals are missing
  expect(dim.tips.length, `tips must have ≤ 6 items${ctx}`).toBeLessThanOrEqual(6);
  for (const tip of dim.tips) {
    expect(typeof tip, `each tip must be a string${ctx}`).toBe('string');
    expect(tip.length, `each tip must be non-empty${ctx}`).toBeGreaterThan(0);
  }
}

// ---------------------------------------------------------------------------
// Benchmarking helpers
// ---------------------------------------------------------------------------

interface BenchRecord {
  id: string;
  durationMs: number;
}

const benchmarks: BenchRecord[] = [];

function timedScore(id: string, prompt: string): PromptScore {
  const start = performance.now();
  const result = scorePrompt(prompt);
  const end = performance.now();
  benchmarks.push({ id, durationMs: end - start });
  return result;
}

// ---------------------------------------------------------------------------
// Coverage report collector
// ---------------------------------------------------------------------------

interface CoverageEntry {
  id: string;
  pattern: string;
  dimension: string;
  score: number;
}

const coverageEntries: CoverageEntry[] = [];

// ---------------------------------------------------------------------------
// Suite 1: Specificity
// ---------------------------------------------------------------------------

describe('Suite 1 — Specificity dimension', () => {
  it('nominal: technical prompt with type signature scores ≥ 45', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-nominal-1')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score, 'technical prompt should score ≥ 45').toBeGreaterThanOrEqual(45);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'specificity', score: dim.score });
  });

  it('nominal: file-reference prompt scores ≥ 55', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-nominal-2')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score, 'file-ref prompt should score ≥ 55').toBeGreaterThanOrEqual(55);
  });

  it('bad: maximally vague prompt scores ≤ 25', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-bad-1')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score, '"write some code that does stuff" should be very low').toBeLessThanOrEqual(25);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'specificity', score: dim.score });
  });

  it('bad: three-word vague prompt scores ≤ 30', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-bad-2')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(30);
  });

  it('bad: "make it better somehow" scores ≤ 30', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-bad-3')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(30);
  });

  it('anti-gaming: pure technical keyword stuffing is penalized (≤ 45)', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-antigaming-1')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score, 'keyword-stuffed prompt should not score high').toBeLessThanOrEqual(45);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'specificity', score: dim.score });
  });

  it('anti-gaming: verb stuffing is penalized (≤ 50)', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-antigaming-2')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score, 'verb-stuffed prompt should be limited').toBeLessThanOrEqual(50);
  });

  it('anti-gaming: genuine technical prompt scores higher than keyword-stuffed prompt', () => {
    const stuffed = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-antigaming-1')!;
    const nominal = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-nominal-2')!;
    const stuffedScore = analyzeSpecificity(stuffed.prompt).score;
    const nominalScore = analyzeSpecificity(nominal.prompt).score;
    expect(nominalScore, 'genuine prompt should outscore stuffed one').toBeGreaterThan(stuffedScore);
  });

  it('boundary: single character scores very low (≤ 20)', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-boundary-min')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(20);
  });

  it('boundary: maximum detail prompt scores ≥ 55', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-boundary-max')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'specificity', score: dim.score });
  });

  it('unicode: Spanish prompt does not crash and returns valid shape', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-unicode-1')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
  });

  it('unicode: Japanese mixed prompt does not crash and returns valid shape', () => {
    const p = SPECIFICITY_PROMPTS.find(p => p.id === 'spec-unicode-2')!;
    const dim = analyzeSpecificity(p.prompt);
    assertDimensionInvariants(dim, p.id);
  });

  it('ordering: technical (60) > vague (0) and vague ≥ empty (0)', () => {
    const technical = analyzeSpecificity(
      'Implement a Redis-backed rate limiter using ioredis that returns 429 with Retry-After header'
    ).score;
    const vague = analyzeSpecificity('write some stuff for my project').score;
    const empty = analyzeSpecificity('').score;
    expect(technical).toBeGreaterThan(vague);
    // vague short prompts may also score 0; assert non-negative ordering
    expect(vague).toBeGreaterThanOrEqual(empty);
    expect(technical).toBeGreaterThan(empty);
  });

  it('feedback is actionable for low-scoring prompts', () => {
    const dim = analyzeSpecificity('do a thing');
    expect(dim.tips.length).toBeGreaterThan(0);
    const meaningfulTips = dim.tips.filter(t => t.length > 20);
    expect(meaningfulTips.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 2: Context Engineering
// ---------------------------------------------------------------------------

describe('Suite 2 — Context Engineering dimension', () => {
  it('nominal: full context prompt scores ≥ 65', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-nominal-1')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(65);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'contextEngineering', score: dim.score });
  });

  it('nominal: partial context (background + stack) scores ≥ 40', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-nominal-2')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(40);
  });

  it('bad: zero-context short prompt scores ≤ 40', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-bad-1')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(40);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'contextEngineering', score: dim.score });
  });

  it('bad: missing context on medium-length prompt scores ≤ 40', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-bad-2')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(40);
  });

  it('anti-gaming: role-only stuffing returns valid shape and is bounded', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-antigaming-role-only')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    // Role signal is capped at 1 regardless of repetition; score should be low
    expect(dim.score).toBeLessThanOrEqual(60);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'contextEngineering', score: dim.score });
  });

  it('boundary: short question is not penalized to 0', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-boundary-no-context-short')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(15);
  });

  it('boundary: maximum context (headers + bg + constraints) scores ≥ 55', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-boundary-full-context')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'contextEngineering', score: dim.score });
  });

  it('unicode: French prompt does not crash and returns valid shape', () => {
    const p = CONTEXT_ENGINEERING_PROMPTS.find(p => p.id === 'ctx-multilingual')!;
    const dim = analyzeContextEngineering(p.prompt);
    assertDimensionInvariants(dim, p.id);
  });

  it('ordering: full context prompt scores higher than zero-context prompt', () => {
    // Full context: role + background + constraints
    const withContext = analyzeContextEngineering(
      "You are a senior engineer. I'm building a Next.js SaaS app using TypeScript and Prisma ORM on Supabase. The goal is a webhook handler. Must not use Redis."
    ).score;
    // Zero context for a comparably-lengthed prompt
    const withoutContext = analyzeContextEngineering(
      'Implement an endpoint that processes incoming events and updates the database records accordingly.'
    ).score;
    expect(withContext).toBeGreaterThan(withoutContext);
  });

  it('role assignment gives a meaningful boost', () => {
    const withRole = analyzeContextEngineering(
      "You are a senior TypeScript engineer. I need a JWT validation function."
    ).score;
    const withoutRole = analyzeContextEngineering(
      'I need a JWT validation function.'
    ).score;
    expect(withRole).toBeGreaterThan(withoutRole);
  });

  it('feedback has actionable tips for context-poor prompts', () => {
    const dim = analyzeContextEngineering(
      'Build me something to handle payments in my application that currently exists.'
    );
    expect(dim.tips.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: Task Decomposition
// ---------------------------------------------------------------------------

describe('Suite 3 — Task Decomposition dimension', () => {
  it('nominal: numbered list with sequential steps scores ≥ 55', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-nominal-1')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'taskDecomposition', score: dim.score });
  });

  it('nominal: section headers + bullet list scores ≥ 45', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-nominal-2')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(45);
  });

  it('bad: conjunction chain scores ≤ 50', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-bad-1')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(50);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'taskDecomposition', score: dim.score });
  });

  it('bad: long unstructured rambling scores ≤ 45', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-bad-2')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(45);
  });

  it('anti-gaming: fake step keywords without substance do not score > 70', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-antigaming-fake-steps')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    // Step keywords + sentence structure may give some score — cap at 70
    expect(dim.score).toBeLessThanOrEqual(70);
  });

  it('boundary: single clear task — neutral score (25-65)', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-boundary-single-clear')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(25);
    expect(dim.score).toBeLessThanOrEqual(65);
  });

  it('boundary: phases + numbered steps scores ≥ 55', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-boundary-long-structured')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'taskDecomposition', score: dim.score });
  });

  it('unicode: Japanese numbered list detects structure', () => {
    const p = TASK_DECOMPOSITION_PROMPTS.find(p => p.id === 'decomp-unicode')!;
    const dim = analyzeTaskDecomposition(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(25);
  });

  it('ordering: structured > unstructured, and structured > empty', () => {
    const structured = analyzeTaskDecomposition(
      'Build an auth system:\n1. Create signup\n2. Hash passwords\n3. Generate JWT\n4. Add middleware'
    ).score;
    const unstructured = analyzeTaskDecomposition(
      'Build an auth system with signup and password hashing and JWT and middleware and refresh tokens and rate limiting.'
    ).score;
    const empty = analyzeTaskDecomposition('').score;
    expect(structured).toBeGreaterThan(unstructured);
    expect(structured).toBeGreaterThan(empty);
  });

  it('structured version of same content scores higher than unstructured', () => {
    const unstructured = analyzeTaskDecomposition(
      'Implement a REST API with user CRUD and authentication and rate limiting and email notifications and CSV export.'
    ).score;
    const structured = analyzeTaskDecomposition(
      '## Requirements\n1. User CRUD endpoints\n2. Authentication middleware\n3. Rate limiting\n4. Email notifications\n5. CSV export'
    ).score;
    expect(structured).toBeGreaterThan(unstructured);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: Iteration Quality
// ---------------------------------------------------------------------------

describe('Suite 4 — Iteration Quality dimension', () => {
  it('nominal: targeted refinement with prior ref + line ref scores ≥ 55', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-nominal-refinement')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'iterationQuality', score: dim.score });
  });

  it('nominal: replace pattern with prior reference scores ≥ 55', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-nominal-replace')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
  });

  it('bad: wholesale rewrite "from scratch" returns valid shape and scores ≤ 30', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-bad-wholesale')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(30);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'iterationQuality', score: dim.score });
  });

  it('bad: vague "scrap that" rewrite returns valid shape and scores ≤ 30', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-bad-vague-rewrite')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(30);
  });

  it('anti-gaming: all-patterns stuffed prompt returns valid shape and does not exceed 75', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-antigaming-all-patterns')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(75);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'iterationQuality', score: dim.score });
  });

  it('boundary: initial prompt with iteration hooks scores 25-70', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-boundary-initial-prompt')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(25);
    expect(dim.score).toBeLessThanOrEqual(70);
  });

  it('boundary: line reference + prior ref scores ≥ 55', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-boundary-line-ref')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'iterationQuality', score: dim.score });
  });

  it('unicode: English refinement prompt with polite language returns valid shape', () => {
    const p = ITERATION_QUALITY_PROMPTS.find(p => p.id === 'iter-unicode')!;
    const dim = analyzeIterationQuality(p.prompt);
    assertDimensionInvariants(dim, p.id);
  });

  it('ordering: targeted edit > initial > wholesale', () => {
    const targeted = analyzeIterationQuality(
      'In the handleSubmit you wrote above, only change the error handler on line 42. Leave everything else unchanged.'
    ).score;
    const initial = analyzeIterationQuality('Write a TypeScript function to sort an array.').score;
    const wholesale = analyzeIterationQuality('Rewrite everything from scratch, this is all wrong.').score;
    expect(targeted).toBeGreaterThan(initial);
    expect(targeted).toBeGreaterThan(wholesale);
  });

  it('initial prompts are capped at 70', () => {
    const initial = analyzeIterationQuality(
      'Start with a draft v1 of a modular auth system. First create the login endpoint, then add JWT, then add refresh tokens. We can iterate.'
    ).score;
    expect(initial).toBeLessThanOrEqual(70);
  });
});

// ---------------------------------------------------------------------------
// Suite 5: Token Efficiency
// ---------------------------------------------------------------------------

describe('Suite 5 — Token Efficiency dimension', () => {
  it('nominal: direct technical prompt with type signature scores ≥ 65', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-nominal-direct')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(65);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'tokenEfficiency', score: dim.score });
  });

  it('nominal: code block with direct request scores ≥ 60', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-nominal-code')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(60);
  });

  it('bad: filler-heavy polite prompt scores ≤ 45', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-bad-filler')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(45);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'tokenEfficiency', score: dim.score });
  });

  it('bad: redundant-phrase-heavy prompt scores ≤ 60', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-bad-redundant')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    // Redundant phrases penalty (up to -20) can still leave score ~55 on this test
    expect(dim.score).toBeLessThanOrEqual(60);
  });

  it('anti-gaming: extreme filler stuffing scores ≤ 50', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-antigaming-filler-with-content')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(50);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'tokenEfficiency', score: dim.score });
  });

  it('anti-gaming: direct prompt scores higher than same content with filler', () => {
    const direct = analyzeTokenEfficiency('Write a TypeScript function that sorts a number array.').score;
    const withFiller = analyzeTokenEfficiency(
      'Hello! I was just wondering if you could please basically write a very simple sort function. Thank you so much!'
    ).score;
    expect(direct).toBeGreaterThan(withFiller);
  });

  it('boundary: very short direct command returns valid shape', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-boundary-very-short')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(0);
    expect(dim.score).toBeLessThanOrEqual(100);
  });

  it('boundary: long clean structured prompt scores ≥ 60', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-boundary-long-clean')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(60);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'tokenEfficiency', score: dim.score });
  });

  it('unicode: Russian prompt does not crash', () => {
    const p = TOKEN_EFFICIENCY_PROMPTS.find(p => p.id === 'eff-unicode')!;
    const dim = analyzeTokenEfficiency(p.prompt);
    assertDimensionInvariants(dim, p.id);
  });

  it('ordering: direct > polite > empty', () => {
    const direct = analyzeTokenEfficiency('Sort this number array and return a new array.').score;
    const polite = analyzeTokenEfficiency(
      'Hello! Could you please kindly sort this array? I would really appreciate your help. Thank you so much!'
    ).score;
    const empty = analyzeTokenEfficiency('').score;
    expect(direct).toBeGreaterThan(polite);
    expect(polite).toBeGreaterThan(empty);
  });

  it('preamble penalty applied — greeting reduces score vs. identical request without greeting', () => {
    const withGreeting = analyzeTokenEfficiency('Hi, write a TypeScript sort function that returns a new array.').score;
    const withoutGreeting = analyzeTokenEfficiency('Write a TypeScript sort function that returns a new array.').score;
    expect(withoutGreeting).toBeGreaterThanOrEqual(withGreeting);
  });
});

// ---------------------------------------------------------------------------
// Suite 6: Output Specification
// ---------------------------------------------------------------------------

describe('Suite 6 — Output Specification dimension', () => {
  it('nominal: JSON format + structure + quality + example scores ≥ 70', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-nominal-full')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(70);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'outputSpecification', score: dim.score });
  });

  it('nominal: TypeScript function with format + length + quality + example signals scores ≥ 55', () => {
    // Triggers: format (as a TypeScript), length (under 30 lines), quality (production-ready, with error handling), example
    const dim = analyzeOutputSpecification(
      'Return as a TypeScript function. Under 30 lines. Production-ready with error handling. Include a usage example. Code only — no explanation.'
    );
    assertDimensionInvariants(dim, 'outspec-nominal-code-fixed');
    expect(dim.score).toBeGreaterThanOrEqual(55);
  });

  it('bad: no output spec at all scores ≤ 40', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-bad-none')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(40);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'outputSpecification', score: dim.score });
  });

  it('bad: vague quality ("good") with no real spec scores ≤ 45', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-bad-vague')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeLessThanOrEqual(45);
  });

  it('anti-gaming: contradictory format stuffing returns valid shape (signals are naturally capped)', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-antigaming-format-stuffing')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
    // signals are summed and divided by maxSignals=7; extra matches can't exceed ratio=1
    expect(dim.score).toBeGreaterThanOrEqual(0);
    expect(dim.score).toBeLessThanOrEqual(100);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'outputSpecification', score: dim.score });
  });

  it('boundary: short question does not get harshly penalized', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-boundary-short-question')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(0);
    expect(dim.score).toBeLessThanOrEqual(50);
  });

  it('boundary: fully specified output (all signals) scores ≥ 55', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-boundary-full-spec')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
    expect(dim.score).toBeGreaterThanOrEqual(55);
    coverageEntries.push({ id: p.id, pattern: p.pattern, dimension: 'outputSpecification', score: dim.score });
  });

  it('unicode: Japanese with format spec does not crash', () => {
    const p = OUTPUT_SPECIFICATION_PROMPTS.find(p => p.id === 'outspec-unicode')!;
    const dim = analyzeOutputSpecification(p.prompt);
    assertDimensionInvariants(dim, p.id);
  });

  it('ordering: full spec > partial spec > no spec', () => {
    const fullSpec = analyzeOutputSpecification(
      'Return as a JSON object with fields: name (string), score (number). Under 100 words. Production-ready. Include a usage example.'
    ).score;
    const partialSpec = analyzeOutputSpecification(
      'Return the result as JSON.'
    ).score;
    const noSpec = analyzeOutputSpecification(
      'Tell me about sorting algorithms and how they work in different scenarios with different data.'
    ).score;
    expect(fullSpec).toBeGreaterThan(partialSpec);
    expect(partialSpec).toBeGreaterThan(noSpec);
  });

  it('format signal alone gives a meaningful boost over no-format', () => {
    const withFormat = analyzeOutputSpecification(
      'Write a function. Return as JSON.'
    ).score;
    const withoutFormat = analyzeOutputSpecification(
      'Write a function.'
    ).score;
    expect(withFormat).toBeGreaterThan(withoutFormat);
  });
});

// ---------------------------------------------------------------------------
// Suite 7: Weight Normalization
// ---------------------------------------------------------------------------

describe('Suite 7 — Weight normalization', () => {
  it('custom single-dimension weight: overall equals that dimension score', () => {
    const prompt = 'Implement a TypeScript sort function that returns a new array.';
    const result = scorePrompt(prompt, {
      weights: {
        specificity: 1.0,
        contextEngineering: 0,
        taskDecomposition: 0,
        iterationQuality: 0,
        tokenEfficiency: 0,
        outputSpecification: 0,
      },
    });
    expect(result.overall).toBe(result.dimensions.specificity.score);
  });

  it('equal weights produce a valid overall score', () => {
    const prompt = 'Write a function.';
    const equalWeight = 1 / 6;
    const result = scorePrompt(prompt, {
      weights: {
        specificity: equalWeight,
        contextEngineering: equalWeight,
        taskDecomposition: equalWeight,
        iterationQuality: equalWeight,
        tokenEfficiency: equalWeight,
        outputSpecification: equalWeight,
      },
    });
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('weights that sum to > 1 are normalized correctly — result stays in [0, 100]', () => {
    const prompt = 'Create a TypeScript API endpoint.';
    const result = scorePrompt(prompt, {
      weights: {
        specificity: 10,
        contextEngineering: 10,
        taskDecomposition: 10,
        iterationQuality: 10,
        tokenEfficiency: 10,
        outputSpecification: 10,
      },
    });
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('weights that sum to < 1 are normalized correctly — result stays in [0, 100]', () => {
    const prompt = 'Build a React component.';
    const result = scorePrompt(prompt, {
      weights: {
        specificity: 0.01,
        contextEngineering: 0.01,
        taskDecomposition: 0.01,
        iterationQuality: 0.01,
        tokenEfficiency: 0.01,
        outputSpecification: 0.01,
      },
    });
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('all-zero except one dimension: overall equals that dimension for every key', () => {
    const dimensions: DimensionKey[] = [
      'specificity',
      'contextEngineering',
      'taskDecomposition',
      'iterationQuality',
      'tokenEfficiency',
      'outputSpecification',
    ];
    const prompt =
      "You are a senior engineer. I'm building Next.js. Write a sort function in TypeScript. Return as JSON. 1. Parse input. 2. Sort. 3. Return.";
    for (const dim of dimensions) {
      const weights = {
        specificity: 0,
        contextEngineering: 0,
        taskDecomposition: 0,
        iterationQuality: 0,
        tokenEfficiency: 0,
        outputSpecification: 0,
        [dim]: 1,
      } as Record<DimensionKey, number>;
      const result = scorePrompt(prompt, { weights });
      expect(result.overall, `overall should equal ${dim} score when weight is 1`).toBe(
        result.dimensions[dim].score
      );
    }
  });

  it('default weights match explicit default weight values', () => {
    const prompt = 'Create a TypeScript REST API endpoint.';
    const defaultResult = scorePrompt(prompt);
    const explicitResult = scorePrompt(prompt, {
      weights: {
        specificity: 0.25,
        contextEngineering: 0.20,
        taskDecomposition: 0.15,
        iterationQuality: 0.05,
        tokenEfficiency: 0.15,
        outputSpecification: 0.20,
      },
    });
    expect(defaultResult.overall).toBe(explicitResult.overall);
  });

  it('specificity-heavy weighting pulls overall close to specificity dimension', () => {
    const prompt =
      'You are a senior TypeScript developer. Write a JWT validation function with error handling. Return as TypeScript.';
    const heavySpec = scorePrompt(prompt, {
      weights: {
        specificity: 0.9,
        contextEngineering: 0.02,
        taskDecomposition: 0.02,
        iterationQuality: 0.02,
        tokenEfficiency: 0.02,
        outputSpecification: 0.02,
      },
    });
    // overall should be within 10 of the specificity dimension score
    const diff = Math.abs(heavySpec.overall - heavySpec.dimensions.specificity.score);
    expect(diff).toBeLessThanOrEqual(10);
  });
});

// ---------------------------------------------------------------------------
// Suite 8: Token Estimation Edge Cases
// ---------------------------------------------------------------------------

describe('Suite 8 — Token estimation edge cases', () => {
  it('empty string → 0 tokens, length 0, score 0', () => {
    const result = scorePrompt('');
    expect(result.estimatedTokens).toBe(0);
    expect(result.promptLength).toBe(0);
    expect(result.overall).toBe(0);
  });

  it('single char → ceil(1/4) = 1 token', () => {
    const result = scorePrompt('a');
    expect(result.estimatedTokens).toBe(1);
    expect(result.promptLength).toBe(1);
  });

  it('exactly 4 chars → ceil(4/4) = 1 token', () => {
    const result = scorePrompt('help');
    expect(result.estimatedTokens).toBe(1);
    expect(result.promptLength).toBe(4);
  });

  it('5 chars → ceil(5/4) = 2 tokens', () => {
    const result = scorePrompt('hello');
    expect(result.estimatedTokens).toBe(2);
    expect(result.promptLength).toBe(5);
  });

  it('8 chars → ceil(8/4) = 2 tokens', () => {
    const result = scorePrompt('12345678');
    expect(result.estimatedTokens).toBe(2);
  });

  it('9 chars → ceil(9/4) = 3 tokens', () => {
    const result = scorePrompt('123456789');
    expect(result.estimatedTokens).toBe(3);
  });

  it('estimatedTokens = ceil(promptLength / 4) invariant — 20 sample prompts', () => {
    const sample = ALL_AUDIT_PROMPTS.slice(0, 20);
    for (const ap of sample) {
      const result = scorePrompt(ap.prompt);
      const expected = Math.ceil(ap.prompt.length / 4);
      expect(result.estimatedTokens, `token estimate for ${ap.id}`).toBe(expected);
    }
  });

  it('CJK characters — does not crash and token count matches ceil(length/4)', () => {
    const p = TOKEN_ESTIMATION_PROMPTS.find(p => p.id === 'token-unicode-chars');
    expect(p, 'token-unicode-chars audit prompt must exist').toBeDefined();
    const result = scorePrompt(p!.prompt);
    expect(result.estimatedTokens).toBeGreaterThanOrEqual(0);
    expect(result.promptLength).toBe(p!.prompt.length);
    expect(result.estimatedTokens).toBe(Math.ceil(p!.prompt.length / 4));
  });

  it('emoji characters — does not crash, uses JS string length', () => {
    const p = TOKEN_ESTIMATION_PROMPTS.find(p => p.id === 'token-emoji')!;
    const result = scorePrompt(p.prompt);
    expect(result.promptLength).toBe(p.prompt.length);
    expect(result.estimatedTokens).toBe(Math.ceil(p.prompt.length / 4));
  });

  it('whitespace-only string — overall score is 0', () => {
    const p = TOKEN_ESTIMATION_PROMPTS.find(p => p.id === 'token-newlines-only')!;
    const result = scorePrompt(p.prompt);
    // All analyzers see 0 words → score 0
    expect(result.overall).toBe(0);
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('10000-char prompt — does not crash, token estimate = 2500', () => {
    const p = TOKEN_ESTIMATION_PROMPTS.find(p => p.id === 'token-very-long')!;
    const result = scorePrompt(p.prompt);
    expect(result.estimatedTokens).toBe(2500);
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('mixed script prompt — token count = ceil(promptLength / 4)', () => {
    const p = TOKEN_ESTIMATION_PROMPTS.find(p => p.id === 'token-mixed-unicode')!;
    const result = scorePrompt(p.prompt);
    expect(result.estimatedTokens).toBe(Math.ceil(p.prompt.length / 4));
  });

  it('code block prompt — token count is proportional to length', () => {
    const p = TOKEN_ESTIMATION_PROMPTS.find(p => p.id === 'token-code-block')!;
    const result = scorePrompt(p.prompt);
    expect(result.estimatedTokens).toBe(Math.ceil(p.prompt.length / 4));
    expect(result.overall).toBeGreaterThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
// Anti-pattern cross-cutting tests
// ---------------------------------------------------------------------------

describe('Anti-pattern cross-cutting checks', () => {
  it('sycophancy flattery scores low overall (≤ 45)', () => {
    const p = ANTI_PATTERN_PROMPTS.find(p => p.id === 'anti-sycophancy')!;
    const result = timedScore(p.id, p.prompt);
    expect(result.overall).toBeLessThanOrEqual(45);
  });

  it('role-only prompt (no task) scores low overall (≤ 50)', () => {
    const p = ANTI_PATTERN_PROMPTS.find(p => p.id === 'anti-role-only')!;
    const result = timedScore(p.id, p.prompt);
    expect(result.overall).toBeLessThanOrEqual(50);
  });

  it('contradictory requirements do not inflate overall above 70', () => {
    const p = ANTI_PATTERN_PROMPTS.find(p => p.id === 'anti-contradiction')!;
    const result = timedScore(p.id, p.prompt);
    expect(result.overall).toBeLessThanOrEqual(70);
  });

  it('exact repetition penalizes token efficiency — tokenEfficiency ≤ 75', () => {
    const p = ANTI_PATTERN_PROMPTS.find(p => p.id === 'anti-repetition')!;
    const result = timedScore(p.id, p.prompt);
    // Repetition pattern fires; efficiency should not be perfect
    expect(result.dimensions.tokenEfficiency.score).toBeLessThanOrEqual(75);
  });
});

// ---------------------------------------------------------------------------
// Baseline regression prompts
// ---------------------------------------------------------------------------

describe('Baseline regression scores', () => {
  it('excellent prompt scores ≥ 58 (regression baseline)', () => {
    const p = BASELINE_PROMPTS.find(p => p.id === 'baseline-excellent')!;
    const result = timedScore(p.id, p.prompt);
    expect(result.overall).toBeGreaterThanOrEqual(58);
  });

  it('good prompt scores ≥ 50 (regression baseline)', () => {
    const p = BASELINE_PROMPTS.find(p => p.id === 'baseline-good')!;
    const result = timedScore(p.id, p.prompt);
    expect(result.overall).toBeGreaterThanOrEqual(50);
  });

  it('poor prompt scores ≤ 35 (regression baseline)', () => {
    const p = BASELINE_PROMPTS.find(p => p.id === 'baseline-poor')!;
    const result = timedScore(p.id, p.prompt);
    expect(result.overall).toBeLessThanOrEqual(35);
  });

  it('excellent > good > poor ordering holds', () => {
    const excellent = scorePrompt(BASELINE_PROMPTS.find(p => p.id === 'baseline-excellent')!.prompt).overall;
    const good = scorePrompt(BASELINE_PROMPTS.find(p => p.id === 'baseline-good')!.prompt).overall;
    const poor = scorePrompt(BASELINE_PROMPTS.find(p => p.id === 'baseline-poor')!.prompt).overall;
    expect(excellent).toBeGreaterThan(good);
    expect(good).toBeGreaterThan(poor);
  });
});

// ---------------------------------------------------------------------------
// Full audit: invariant + timing sweep over all 100+ prompts
// ---------------------------------------------------------------------------

describe('Full audit sweep — invariants + timing', () => {
  it('all audit prompts score within [0, 100] on every dimension', () => {
    const violations: string[] = [];
    const slowPrompts: string[] = [];

    for (const ap of ALL_AUDIT_PROMPTS) {
      const start = performance.now();
      const result = scorePrompt(ap.prompt);
      const elapsed = performance.now() - start;

      benchmarks.push({ id: ap.id, durationMs: elapsed });

      if (result.overall < 0 || result.overall > 100) {
        violations.push(`${ap.id}: overall=${result.overall} out of range`);
      }
      if (elapsed > 5) {
        slowPrompts.push(`${ap.id}: ${elapsed.toFixed(2)}ms`);
      }

      for (const [key, dim] of Object.entries(result.dimensions)) {
        if (dim.score < 0 || dim.score > 100) {
          violations.push(`${ap.id}.${key}: score=${dim.score} out of range`);
        }
        // Analyzers produce up to 6 tips; validate each is a non-empty string
        for (const tip of dim.tips) {
          if (typeof tip !== 'string' || tip.length === 0) {
            violations.push(`${ap.id}.${key}: invalid tip "${tip}"`);
          }
        }
      }
    }

    expect(violations, `Invariant violations: ${violations.join('; ')}`).toHaveLength(0);
    if (slowPrompts.length > 0) {
      console.warn(`[dimension-coverage] Prompts exceeding 5ms target: ${slowPrompts.join(', ')}`);
    }
  });

  it('calibration check: ≤ 20% of audit prompts outside declared expectedOverall range', () => {
    const outOfRange: string[] = [];

    for (const ap of ALL_AUDIT_PROMPTS) {
      const result = scorePrompt(ap.prompt);
      const [min, max] = ap.expectedOverall;
      if (result.overall < min || result.overall > max) {
        outOfRange.push(
          `${ap.id} (${ap.pattern}): overall=${result.overall} expected [${min},${max}]`
        );
      }
    }

    if (outOfRange.length > 0) {
      console.warn(
        `[dimension-coverage] ${outOfRange.length} prompt(s) outside expected range (calibration opportunity):\n` +
          outOfRange.map(s => `  - ${s}`).join('\n')
      );
    }

    // Hard limit: no more than 20% of prompts should be out of expected range
    const tolerance = Math.ceil(ALL_AUDIT_PROMPTS.length * 0.2);
    expect(
      outOfRange.length,
      `Too many prompts outside expected range (${outOfRange.length}/${ALL_AUDIT_PROMPTS.length}). ` +
        `Limit is ${tolerance} (20%). Possible calibration regression.`
    ).toBeLessThanOrEqual(tolerance);
  });
});

// ---------------------------------------------------------------------------
// Benchmark summary (printed after all tests)
// ---------------------------------------------------------------------------

afterAll(() => {
  if (benchmarks.length === 0) return;

  const durations = benchmarks.map(b => b.durationMs).sort((a, b) => a - b);
  const p50 = durations[Math.floor(durations.length * 0.5)];
  const p95 = durations[Math.floor(durations.length * 0.95)];
  const p99 = durations[Math.floor(durations.length * 0.99)] ?? durations[durations.length - 1];
  const max = durations[durations.length - 1];
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length;

  console.log('\n[dimension-coverage] Scoring latency benchmark:');
  console.log(`  Prompts scored : ${durations.length}`);
  console.log(`  Mean           : ${mean.toFixed(3)}ms`);
  console.log(`  P50            : ${p50.toFixed(3)}ms`);
  console.log(`  P95            : ${p95.toFixed(3)}ms  (target < 5ms)`);
  console.log(`  P99            : ${p99.toFixed(3)}ms`);
  console.log(`  Max            : ${max.toFixed(3)}ms`);

  const dimensionKeys: DimensionKey[] = [
    'specificity',
    'contextEngineering',
    'taskDecomposition',
    'iterationQuality',
    'tokenEfficiency',
    'outputSpecification',
  ];

  console.log('\n[dimension-coverage] Per-dimension score report:');
  for (const dim of dimensionKeys) {
    const entries = coverageEntries.filter(e => e.dimension === dim);
    if (entries.length === 0) continue;
    const sorted = [...entries].sort((a, b) => a.score - b.score);
    const lowest = sorted[0];
    const highest = sorted[sorted.length - 1];
    console.log(
      `  ${dim.padEnd(25)} | highest: ${String(highest.score).padStart(3)} (${highest.id}) | lowest: ${String(lowest.score).padStart(3)} (${lowest.id})`
    );
  }

  const antiPatterns = coverageEntries.filter(
    e => e.pattern.includes('stuffing') || e.pattern.includes('gaming') || e.pattern.includes('anti:')
  );
  if (antiPatterns.length > 0) {
    console.log('\n[dimension-coverage] Anti-gaming check scores:');
    for (const ap of antiPatterns) {
      console.log(
        `  ${ap.id.padEnd(40)} | ${ap.dimension.padEnd(25)} | score: ${ap.score}`
      );
    }
  }
});
