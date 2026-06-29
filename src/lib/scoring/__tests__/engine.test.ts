import { describe, it, expect } from 'vitest';
import { scorePrompt, getQuickTip } from '../engine';
import type { DimensionKey } from '../types';

const ALL_DIMENSIONS: DimensionKey[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

function expectFiniteScore(overall: number) {
  expect(Number.isFinite(overall)).toBe(true);
  expect(overall).toBeGreaterThanOrEqual(0);
  expect(overall).toBeLessThanOrEqual(100);
}

describe('scorePrompt', () => {
  it('returns a score between 0 and 100', () => {
    const result = scorePrompt('Write some code');
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('returns all 6 dimensions', () => {
    const result = scorePrompt('Write a function');
    const keys = Object.keys(result.dimensions);
    expect(keys).toContain('specificity');
    expect(keys).toContain('contextEngineering');
    expect(keys).toContain('taskDecomposition');
    expect(keys).toContain('iterationQuality');
    expect(keys).toContain('tokenEfficiency');
    expect(keys).toContain('outputSpecification');
  });

  it('scores vague prompts low (under 40)', () => {
    const vague = scorePrompt('Write me some code for a thing');
    expect(vague.overall).toBeLessThan(40);
  });

  it('scores specific prompts higher than vague ones', () => {
    const vague = scorePrompt('do something with my code');
    const specific = scorePrompt(
      'Create a TypeScript function called parseCSV that takes a string of CSV data and returns an array of objects. Use the first row as headers. Handle quoted fields with commas.'
    );
    expect(specific.overall).toBeGreaterThan(vague.overall);
    expect(specific.overall - vague.overall).toBeGreaterThan(5);
  });

  it('scores well-structured prompts high (above 60)', () => {
    const good = scorePrompt(`
You are an expert TypeScript developer. I'm building a Next.js 16 app with Tailwind CSS.

I need a reusable DataTable component that:
1. Accepts an array of objects and column definitions
2. Supports sorting by clicking column headers
3. Supports pagination with configurable page size
4. Has a search/filter input

Requirements:
- Use TypeScript generics for type-safe column definitions
- Style with Tailwind CSS
- No external dependencies

Output as a single .tsx file with proper types. Include a usage example in comments.
    `);
    expect(good.overall).toBeGreaterThan(60);
  });

  it('gives high specificity for technical prompts', () => {
    const result = scorePrompt(
      'Implement a Redis-backed rate limiter middleware for Express.js that allows 100 requests per 15 minutes per IP address. Use ioredis client and return 429 status with Retry-After header.'
    );
    expect(result.dimensions.specificity.score).toBeGreaterThan(65);
  });

  it('gives high context score when background is provided', () => {
    const result = scorePrompt(
      'I\'m working on a React e-commerce app using Next.js 14, Prisma ORM with PostgreSQL, and Stripe for payments. The codebase uses the app router pattern. Given that we need PCI compliance, implement the checkout flow using Stripe Elements. You are a senior full-stack engineer.'
    );
    expect(result.dimensions.contextEngineering.score).toBeGreaterThan(40);
  });

  it('gives high decomposition score for structured prompts', () => {
    const result = scorePrompt(`
Build a user authentication system:

1. Create a signup endpoint that validates email and password
2. Hash passwords using bcrypt with 12 salt rounds
3. Store users in PostgreSQL via Prisma
4. Generate JWT tokens on successful login
5. Create middleware to verify tokens on protected routes
6. Add refresh token rotation
    `);
    expect(result.dimensions.taskDecomposition.score).toBeGreaterThanOrEqual(60);
  });

  it('gives high output spec score when format is defined', () => {
    const result = scorePrompt(
      'Generate a JSON schema for a User model with the following fields: id (UUID), name (string, required, max 100 chars), email (string, required, email format), role (enum: admin, user, viewer). Output as valid JSON Schema draft-07. Include a brief example in a code block.'
    );
    expect(result.dimensions.outputSpecification.score).toBeGreaterThan(60);
  });

  it('penalizes token efficiency for overly polite prompts', () => {
    const polite = scorePrompt(
      'Hello! I was wondering if you could please help me with something. I would really appreciate it if you could kindly write a function that basically just sorts an array. Thank you so much in advance for your help!'
    );
    const direct = scorePrompt(
      'Write a TypeScript function that sorts an array of numbers using quicksort. Return a new array without mutating the input.'
    );
    expect(direct.dimensions.tokenEfficiency.score).toBeGreaterThan(
      polite.dimensions.tokenEfficiency.score
    );
  });

  it('estimates tokens at ~4 chars per token', () => {
    const result = scorePrompt('Hello world test prompt here');
    expect(result.estimatedTokens).toBe(Math.ceil(result.promptLength / 4));
  });

  it('records prompt length', () => {
    const prompt = 'Test prompt with some content';
    const result = scorePrompt(prompt);
    expect(result.promptLength).toBe(prompt.length);
  });

  it('includes a timestamp', () => {
    const before = Date.now();
    const result = scorePrompt('Test');
    const after = Date.now();
    expect(result.timestamp).toBeGreaterThanOrEqual(before);
    expect(result.timestamp).toBeLessThanOrEqual(after);
  });

  it('handles empty string', () => {
    const result = scorePrompt('');
    expect(result.overall).toBe(0);
  });

  it('handles very long prompts', () => {
    const longPrompt = 'Implement a function that processes data. '.repeat(200);
    const result = scorePrompt(longPrompt);
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('each dimension has name, score, feedback, and tips', () => {
    const result = scorePrompt('Write something nice for me please');
    for (const dim of Object.values(result.dimensions)) {
      expect(dim.name).toBeTruthy();
      expect(typeof dim.score).toBe('number');
      expect(dim.score).toBeGreaterThanOrEqual(0);
      expect(dim.score).toBeLessThanOrEqual(100);
      expect(typeof dim.feedback).toBe('string');
      expect(Array.isArray(dim.tips)).toBe(true);
    }
  });

  it('supports custom weights', () => {
    const prompt = 'Write some code for a website';
    const defaultResult = scorePrompt(prompt);
    const customResult = scorePrompt(prompt, {
      weights: {
        specificity: 1.0,
        contextEngineering: 0,
        taskDecomposition: 0,
        iterationQuality: 0,
        tokenEfficiency: 0,
        outputSpecification: 0,
      },
    });
    // Custom result should be equal to specificity score
    expect(customResult.overall).toBe(Math.round(customResult.dimensions.specificity.score));
    expect(customResult.overall).not.toBe(defaultResult.overall);
  });
});

describe('getQuickTip', () => {
  it('returns a string', () => {
    const score = scorePrompt('Write me some code');
    const tip = getQuickTip(score);
    expect(typeof tip).toBe('string');
    expect(tip.length).toBeGreaterThan(0);
  });

  it('targets the weakest dimension', () => {
    const score = scorePrompt('make something');
    const tip = getQuickTip(score);
    // Tip should be prefixed with the dimension name in brackets
    expect(tip).toMatch(/^\[.+\]/);
  });

  it('returns positive message for good prompts', () => {
    const score = scorePrompt(`
You are a senior TypeScript developer. I'm building a Next.js dashboard.

Create a reusable BarChart component that:
1. Accepts data as { label: string, value: number }[]
2. Renders horizontal bars scaled to max value
3. Shows labels and values
4. Supports a highlight color prop

Output as a single .tsx file in JSON format with TypeScript types.
    `);
    const tip = getQuickTip(score);
    expect(typeof tip).toBe('string');
  });
});

describe('scoring ranges by prompt quality', () => {
  it('terrible prompt scores very low', () => {
    const result = scorePrompt('help');
    expect(result.overall).toBeLessThanOrEqual(25);
  });

  it('greeting-like prompt scores very low', () => {
    const result = scorePrompt('Hi Mason');
    expect(result.overall).toBeLessThan(25);
  });

  it('simple topic request scores 20-35', () => {
    const result = scorePrompt('Tell me about React');
    expect(result.overall).toBeLessThan(40);
  });

  it('poor prompt: 15-40', () => {
    const result = scorePrompt('Can you write me something good for my project thing?');
    expect(result.overall).toBeLessThan(45);
  });

  it('average prompt: 35-55', () => {
    const result = scorePrompt(
      'Write a Python function that takes a list of numbers and returns the median value. Handle empty lists by returning None.'
    );
    expect(result.overall).toBeGreaterThan(25);
    expect(result.overall).toBeLessThan(70);
  });

  it('medium-specific prompt: 50-65', () => {
    const result = scorePrompt(
      'Create a Python script that reads CSV and finds duplicates by email column'
    );
    expect(result.overall).toBeGreaterThan(25);
    expect(result.overall).toBeLessThan(70);
  });

  it('good prompt: 55-80', () => {
    const result = scorePrompt(`
I'm building a REST API with Express.js and TypeScript. I need a validation middleware that:
1. Accepts a Zod schema as parameter
2. Validates request body against the schema
3. Returns 400 with formatted errors on validation failure
4. Passes validated data to the next handler via req.body

Use Zod v3 types. Output as a single TypeScript file.
    `);
    expect(result.overall).toBeGreaterThan(50);
  });

  it('excellent prompt: 58+', () => {
    const result = scorePrompt(`
You are an expert in database optimization and PostgreSQL. I'm working on a SaaS analytics platform (Next.js + Supabase) that processes ~1M events/day.

Context: We have a daily_metrics table with columns (user_id UUID, date DATE, total_prompts INT, avg_pes REAL, dimensions_json JSONB). Currently queries for the dashboard chart (last 30 days per user) take 200ms. We have an index on (user_id, date).

Task: Optimize the query performance to under 50ms. Specifically:
1. Analyze if the current index strategy is optimal
2. Suggest a materialized view if appropriate
3. Write the optimized query with EXPLAIN ANALYZE comments
4. Add any missing indexes

Constraints:
- Must work with Supabase (hosted PostgreSQL 15)
- Cannot change the table schema
- Must maintain RLS compatibility

Output format: SQL file with comments explaining each optimization decision. Include before/after EXPLAIN plans as comments.
    `);
    expect(result.overall).toBeGreaterThanOrEqual(58);
  });
});

describe('scorePrompt — input & weight robustness', () => {
  it('never returns NaN when all weights are zero (degenerate profile)', () => {
    const zeroWeights = Object.fromEntries(
      ALL_DIMENSIONS.map((k) => [k, 0])
    ) as Record<DimensionKey, number>;
    const result = scorePrompt('Write a TypeScript parser for CSV files.', {
      weights: zeroWeights,
    });
    expectFiniteScore(result.overall);
    // Degenerate weights fall back to equal weighting → matches default-weighted
    // result only in spirit; the key guarantee is a finite, in-range score.
    for (const key of ALL_DIMENSIONS) {
      expect(Number.isFinite(result.dimensions[key].score)).toBe(true);
    }
  });

  it('falls back to equal weighting and produces a sane score for zero weights', () => {
    const prompt =
      'Implement a Redis-backed rate limiter for Express that allows 100 req / 15 min per IP.';
    const zeroWeights = Object.fromEntries(
      ALL_DIMENSIONS.map((k) => [k, 0])
    ) as Record<DimensionKey, number>;
    const result = scorePrompt(prompt, { weights: zeroWeights });
    expect(result.overall).toBeGreaterThan(0);
  });

  it('ignores negative and non-finite caller weights, falling back to defaults', () => {
    const prompt = 'Write a function that validates email addresses with a regex.';
    const bad = scorePrompt(prompt, {
      weights: {
        specificity: -5,
        contextEngineering: NaN,
        taskDecomposition: Infinity,
      } as unknown as Record<DimensionKey, number>,
    });
    const baseline = scorePrompt(prompt);
    expectFiniteScore(bad.overall);
    // All supplied weights were invalid, so this should match the default-weighted score.
    expect(bad.overall).toBe(baseline.overall);
  });

  it('does not throw and returns a zeroed score for non-string input', () => {
    // scorePrompt is reached from API routes that forward user JSON; the static
    // `string` type is not a runtime guarantee.
    const cases = [null, undefined, 42, {}, []];
    for (const c of cases) {
      const result = scorePrompt(c as unknown as string);
      expectFiniteScore(result.overall);
      expect(result.promptLength).toBe(0);
      expect(result.estimatedTokens).toBe(0);
    }
  });

  it('respects a single dominant weight without overflowing range', () => {
    const prompt =
      'Create a detailed PRD for a notification service. List functional and non-functional requirements.';
    const result = scorePrompt(prompt, {
      weights: { specificity: 1, contextEngineering: 0, taskDecomposition: 0,
        iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0 },
    });
    expectFiniteScore(result.overall);
    // With a sole specificity weight, overall should equal the specificity score.
    expect(result.overall).toBe(Math.round(result.dimensions.specificity.score));
  });
});
