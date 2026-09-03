/**
 * Tests for POST /api/analytics/calibrate-dimensions
 *
 * These tests exercise the HTTP layer by constructing NextRequest objects and
 * calling the route handler directly — no live server or DB required.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

// ---------------------------------------------------------------------------
// Mock dependencies before importing the route
// vi.mock is hoisted — factories must not reference variables declared below.
// Use vi.fn() inline and reassign in beforeEach via the module reference.
// ---------------------------------------------------------------------------

// Mock rate limiter — always allow by default
vi.mock('@/lib/rate-limit-db', () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true }),
}));

// Mock supabase — use inline fns so the factory has no outer references
vi.mock('@/lib/supabase/server', () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-123' } } }),
    },
    from: vi.fn().mockReturnValue({
      insert: vi.fn().mockResolvedValue({ error: null }),
      upsert: vi.fn().mockResolvedValue({ error: null }),
    }),
  })),
}));

// ---------------------------------------------------------------------------
// Now import route (after mocks are set up)
// ---------------------------------------------------------------------------

import { POST } from '../route';
import { createServerClient } from '@/lib/supabase/server';
import { rateLimitDb } from '@/lib/rate-limit-db';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(body: unknown, headers?: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/analytics/calibrate-dimensions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': '127.0.0.1',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const MINIMAL_SAMPLE = {
  raw_prompt: 'Write a TypeScript function that validates an email address.',
  user_labels: { specificity: 'good' },
};

const MULTI_DIM_SAMPLE = {
  raw_prompt: 'I am building a Next.js SaaS app. Implement rate limiting using Redis. Return JSON.',
  user_labels: {
    specificity: 'good',
    contextEngineering: 'fair',
    outputSpecification: 'excellent',
  },
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

/** Helper: get the mocked createServerClient and reset it to a fresh working state */
function resetSupabaseMock(overrides?: { getUserResult?: object; insertError?: Error }) {
  const insertFn = overrides?.insertError
    ? vi.fn().mockRejectedValue(overrides.insertError)
    : vi.fn().mockResolvedValue({ error: null });
  const upsertFn = vi.fn().mockResolvedValue({ error: null });
  const fromFn = vi.fn().mockReturnValue({ insert: insertFn, upsert: upsertFn });
  const getUserFn = vi.fn().mockResolvedValue(
    overrides?.getUserResult ?? { data: { user: { id: 'user-123' } } },
  );
  vi.mocked(createServerClient).mockReturnValue({
    auth: { getUser: getUserFn },
    from: fromFn,
  } as unknown as ReturnType<typeof createServerClient>);
  return { insertFn, upsertFn, fromFn, getUserFn };
}

describe('POST /api/analytics/calibrate-dimensions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSupabaseMock();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // --- 400: input validation ---

  it('returns 400 for invalid JSON body', async () => {
    const req = new NextRequest('http://localhost/api/analytics/calibrate-dimensions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json{{{',
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/invalid_json/);
  });

  it('returns 400 when samples is not an array', async () => {
    const res = await POST(makeRequest({ samples: 'not an array' }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/array/);
  });

  it('returns 400 when samples array is empty', async () => {
    const res = await POST(makeRequest({ samples: [] }));
    expect(res.status).toBe(400);
  });

  it('returns 400 when samples exceeds 500', async () => {
    const samples = Array.from({ length: 501 }, () => MINIMAL_SAMPLE);
    const res = await POST(makeRequest({ samples }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/500/);
  });

  it('returns 400 for sample with empty raw_prompt', async () => {
    const res = await POST(makeRequest({
      samples: [{ raw_prompt: '', user_labels: { specificity: 'good' } }],
    }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details).toBeDefined();
    expect(Array.isArray(body.details)).toBe(true);
  });

  it('returns 400 for sample with raw_prompt exceeding 10,000 chars', async () => {
    const res = await POST(makeRequest({
      samples: [{
        raw_prompt: 'a'.repeat(10001),
        user_labels: { specificity: 'good' },
      }],
    }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for sample with invalid quality label', async () => {
    const res = await POST(makeRequest({
      samples: [{
        raw_prompt: 'Write something',
        user_labels: { specificity: 'amazing' },
      }],
    }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details[0]).toMatch(/Invalid quality label/);
  });

  it('returns 400 for sample with unknown dimension key', async () => {
    const res = await POST(makeRequest({
      samples: [{
        raw_prompt: 'Write something',
        user_labels: { fluency: 'good' },
      }],
    }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details[0]).toMatch(/Unknown dimension/);
  });

  it('returns 400 for sample missing user_labels', async () => {
    const res = await POST(makeRequest({
      samples: [{ raw_prompt: 'Write something' }],
    }));
    expect(res.status).toBe(400);
  });

  // --- 200: successful responses ---

  it('returns 200 for a valid single sample', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    expect(res.status).toBe(200);
  });

  it('response includes all 6 dimensions', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    const body = await res.json();
    expect(body.dimensions).toBeDefined();
    const dimKeys = Object.keys(body.dimensions);
    expect(dimKeys).toContain('specificity');
    expect(dimKeys).toContain('contextEngineering');
    expect(dimKeys).toContain('taskDecomposition');
    expect(dimKeys).toContain('iterationQuality');
    expect(dimKeys).toContain('tokenEfficiency');
    expect(dimKeys).toContain('outputSpecification');
  });

  it('response includes totalSamples matching input', async () => {
    const samples = [MINIMAL_SAMPLE, MULTI_DIM_SAMPLE];
    const res = await POST(makeRequest({ samples }));
    const body = await res.json();
    expect(body.totalSamples).toBe(2);
  });

  it('response includes analyzerVersion', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    const body = await res.json();
    expect(typeof body.analyzerVersion).toBe('string');
    expect(body.analyzerVersion.length).toBeGreaterThan(0);
  });

  it('response includes generatedAt timestamp', async () => {
    const before = Date.now();
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    const after = Date.now();
    const body = await res.json();
    expect(body.generatedAt).toBeGreaterThanOrEqual(before);
    expect(body.generatedAt).toBeLessThanOrEqual(after);
  });

  it('response includes compressionWarnings array', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    const body = await res.json();
    expect(Array.isArray(body.compressionWarnings)).toBe(true);
  });

  it('each dimension vector has expected fields', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    const body = await res.json();
    const dim = body.dimensions.specificity;
    expect(typeof dim.sampleCount).toBe('number');
    expect(typeof dim.scoreOffset).toBe('number');
    expect(typeof dim.isConfident).toBe('boolean');
    expect(dim.histogram).toBeDefined();
    expect(dim.confidenceInterval).toBeDefined();
  });

  it('bulk import with 50 samples processes all', async () => {
    const samples = Array.from({ length: 50 }, (_, i) => ({
      raw_prompt: `Write a function that does thing ${i}. Use TypeScript and return an array.`,
      user_labels: { specificity: i % 2 === 0 ? 'good' : 'fair' },
    }));
    const res = await POST(makeRequest({ samples }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.totalSamples).toBe(50);
  });

  it('custom analyzer_version is reflected in response', async () => {
    const res = await POST(makeRequest({
      samples: [MINIMAL_SAMPLE],
      analyzer_version: '2.0.0',
    }));
    const body = await res.json();
    expect(body.analyzerVersion).toBe('2.0.0');
  });

  // --- persist: false (default) ---

  it('does not persist when persist is false', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE], persist: false }));
    const body = await res.json();
    expect(body.persisted).toBe(false);
    // DB methods should not have been called
    const client = vi.mocked(createServerClient).mock.results[0]?.value;
    if (client) {
      expect(client.from).not.toHaveBeenCalled();
    }
  });

  it('does not persist when persist is omitted', async () => {
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    const body = await res.json();
    expect(body.persisted).toBe(false);
  });

  // --- persist: true ---

  it('persists calibration when persist is true and user is authenticated', async () => {
    const { fromFn, insertFn } = resetSupabaseMock();
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE], persist: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.persisted).toBe(true);
    expect(body.userId).toBe('user-123');
    expect(fromFn).not.toHaveBeenCalledWith('calibration_samples');
    const analyticsInsert = insertFn.mock.calls.find(
      ([payload]) => payload && typeof payload === 'object' && 'prompts' in payload,
    );
    expect(analyticsInsert?.[0].prompts).toEqual([]);
  });

  it('still returns 200 even when DB persistence fails', async () => {
    resetSupabaseMock({ insertError: new Error('DB connection refused') });
    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE], persist: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    // persisted should be false but we still got the report
    expect(body.dimensions).toBeDefined();
  });

  it('returns partial validation errors (up to 10)', async () => {
    const badSamples = Array.from({ length: 15 }, () => ({
      raw_prompt: 'test',
      user_labels: { specificity: 'amazing' },
    }));
    const res = await POST(makeRequest({ samples: badSamples }));
    expect(res.status).toBe(400);
    const body = await res.json();
    // Should cap reported errors at 10
    expect(body.details.length).toBeLessThanOrEqual(10);
  });

  // --- rate limiting ---

  it('returns 429 when rate limited', async () => {
    vi.mocked(rateLimitDb).mockResolvedValueOnce({ success: false, remaining: 0 });

    const res = await POST(makeRequest({ samples: [MINIMAL_SAMPLE] }));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toBe('rate_limited');
  });
});
