import { describe, it, expect } from 'vitest';
import { generateDimensionCoaching } from '../analyzers';
import { scorePrompt } from '../engine';
import type { DimensionKey, CoachingLesson } from '../types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function assertLessonShape(lesson: CoachingLesson) {
  expect(typeof lesson.dimension).toBe('string');
  expect(typeof lesson.score).toBe('number');
  expect(lesson.score).toBeGreaterThanOrEqual(0);
  expect(lesson.score).toBeLessThanOrEqual(100);
  expect(typeof lesson.lesson).toBe('string');
  expect(lesson.lesson.length).toBeGreaterThan(10);
  expect(Array.isArray(lesson.actionItems)).toBe(true);
  expect(lesson.actionItems.length).toBeGreaterThanOrEqual(1);
  expect(typeof lesson.example).toBe('string');
  expect(lesson.example.length).toBeGreaterThan(5);
  expect(typeof lesson.estimatedImpact).toBe('number');
  expect(lesson.estimatedImpact).toBeGreaterThanOrEqual(0);
  expect(lesson.estimatedImpact).toBeLessThanOrEqual(15);
  expect(lesson.isAiGenerated).toBe(false); // heuristic path
}

function score(prompt: string) {
  return scorePrompt(prompt);
}

// ---------------------------------------------------------------------------
// Test 1 — Specificity, low score: vague prompt triggers anti-pattern lesson
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — specificity', () => {
  it('low score: returns lesson with vague anti-patterns detected', () => {
    const vague = 'do something nice with the stuff in my thing';
    const scored = score(vague);
    const lesson = generateDimensionCoaching(
      'specificity',
      scored.dimensions.specificity,
      vague,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('specificity');
    // Should mention detected anti-patterns
    expect(lesson.lesson).toMatch(/nice|stuff|thing/i);
    // Low score path should give more action items (lowActionItems has 4)
    expect(lesson.actionItems.length).toBeGreaterThanOrEqual(3);
    // Impact > 0 for a low-scoring prompt
    expect(lesson.estimatedImpact).toBeGreaterThan(0);
  });

  it('high score: returns high-score lesson without anti-pattern injection', () => {
    const precise =
      'implement a TypeScript function in src/utils/paginate.ts that slices an array into pages of size N, returns the correct 0-indexed slice, and throws RangeError when page < 0 or pageSize < 1';
    const scored = score(precise);
    const lesson = generateDimensionCoaching(
      'specificity',
      scored.dimensions.specificity,
      precise,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('specificity');
    // High-score lesson should mention acceptance criteria / testable
    expect(lesson.lesson.toLowerCase()).toMatch(/accep|testable|criteria|sharpen|solid/i);
  });
});

// ---------------------------------------------------------------------------
// Test 2 — Context Engineering, low score: no background context
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — contextEngineering', () => {
  it('low score: lesson directs user to add project background', () => {
    const noContext = 'write a caching layer';
    const scored = score(noContext);
    const lesson = generateDimensionCoaching(
      'contextEngineering',
      scored.dimensions.contextEngineering,
      noContext,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('contextEngineering');
    expect(lesson.lesson.toLowerCase()).toMatch(/context|background|stack|project/i);
    expect(lesson.actionItems[0].toLowerCase()).toMatch(/building|context|stack|role/i);
  });

  it('high score (score>=60): lesson nudges toward pre-empting follow-up questions', () => {
    // Manually supply a high score object to test the high-score lesson path
    const highScore = { name: 'Context Engineering', score: 75, feedback: 'Rich context.', tips: [] };
    const lesson = generateDimensionCoaching(
      'contextEngineering',
      highScore,
      'some prompt',
    );

    assertLessonShape(lesson);
    // High-score path — should contain positive/stretch language
    expect(lesson.lesson.toLowerCase()).toMatch(/pre.empt|strong|solid|further|push/i);
  });
});

// ---------------------------------------------------------------------------
// Test 3 — Task Decomposition, low score: conjunction-chain prompt
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — taskDecomposition', () => {
  it('low score with conjunction chain: detects anti-pattern and suggests structure', () => {
    const chained =
      'build a login page and also add auth and also redirect the user and moreover add error handling and furthermore add rate limiting';
    const scored = score(chained);
    const lesson = generateDimensionCoaching(
      'taskDecomposition',
      scored.dimensions.taskDecomposition,
      chained,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('taskDecomposition');
    // Anti-pattern should be mentioned (conjunction chain matched)
    expect(lesson.lesson).toMatch(/and\s+also|furthermore|moreover/i);
    // Action items should guide toward numbered steps
    const allText = lesson.actionItems.join(' ').toLowerCase();
    expect(allText).toMatch(/numbered|bullet|step|list/i);
  });
});

// ---------------------------------------------------------------------------
// Test 4 — Iteration Quality, low score: wholesale rewrite
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — iterationQuality', () => {
  it('low score with wholesale rewrite: lesson stresses targeted edits', () => {
    const rewrite = 'completely redo the auth module from scratch';
    const scored = score(rewrite);
    const lesson = generateDimensionCoaching(
      'iterationQuality',
      scored.dimensions.iterationQuality,
      rewrite,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('iterationQuality');
    // Should steer away from wholesale rewrites
    expect(lesson.lesson.toLowerCase()).toMatch(/target|surgical|keep.*change|specific|broad/i);
  });
});

// ---------------------------------------------------------------------------
// Test 5 — Token Efficiency, low score: filler-heavy prompt
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — tokenEfficiency', () => {
  it('low score with filler words: lesson lists specific fillers found', () => {
    const filler =
      'Hello! I was just really basically wondering if you could please kindly actually write a very simple function that literally just sorts an array';
    const scored = score(filler);
    const lesson = generateDimensionCoaching(
      'tokenEfficiency',
      scored.dimensions.tokenEfficiency,
      filler,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('tokenEfficiency');
    // Lesson should reference filler detection
    expect(lesson.lesson.toLowerCase()).toMatch(/filler|token|just|really|basically|actually/i);
  });
});

// ---------------------------------------------------------------------------
// Test 6 — Output Specification, low score: no output spec
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — outputSpecification', () => {
  it('low score: lesson explains missing format/length/quality spec', () => {
    const noSpec = 'give me something for validating emails';
    const scored = score(noSpec);
    const lesson = generateDimensionCoaching(
      'outputSpecification',
      scored.dimensions.outputSpecification,
      noSpec,
    );

    assertLessonShape(lesson);
    expect(lesson.dimension).toBe('outputSpecification');
    expect(lesson.lesson.toLowerCase()).toMatch(/format|length|structure|spec/i);
  });
});

// ---------------------------------------------------------------------------
// Test 7 — Token efficiency edge case: extremely long prompt (token budget check)
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — token efficiency edge case', () => {
  it('very long prompt (5000 chars): estimatedImpact stays within 0-15 bounds', () => {
    const longFiller = ('just really basically write something nice. '.repeat(120)).trim();
    const scored = score(longFiller);
    const lesson = generateDimensionCoaching(
      'tokenEfficiency',
      scored.dimensions.tokenEfficiency,
      longFiller,
    );

    assertLessonShape(lesson);
    // Crucial bound check
    expect(lesson.estimatedImpact).toBeGreaterThanOrEqual(0);
    expect(lesson.estimatedImpact).toBeLessThanOrEqual(15);
    expect(lesson.isAiGenerated).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Test 8 — Expert-tier score: estimatedImpact is 0 (no next tier)
// ---------------------------------------------------------------------------
describe('generateDimensionCoaching — expert score', () => {
  it('score >= 86: estimatedImpact is 0 (already at top tier)', () => {
    // Craft a dimension score object manually at expert level
    const expertScore = { name: 'Specificity', score: 92, feedback: 'Expert.', tips: [] };
    const lesson = generateDimensionCoaching('specificity', expertScore, 'implement quicksort');

    assertLessonShape(lesson);
    expect(lesson.estimatedImpact).toBe(0);
    // Should use high-score lesson text
    expect(lesson.lesson.toLowerCase()).toMatch(/solid|accep|testable|criteria|sharpen/i);
  });
});
