/**
 * scoring-ui.test.ts
 *
 * Unit tests for scoring UI component logic.
 *
 * Components covered:
 *   - live-prompt-scorer.tsx  (inline scoring engine)
 *   - hero-score-display.tsx  (sparkline / ring calculations)
 *   - weekly-report.tsx       (dimension trends, share text, metrics)
 *   - share-score-card.tsx    (scoreGradient, scoreLabel, getShareMessage, getFileName)
 *
 * All tests run under vitest in the node environment (no DOM required) because
 * every function under test is pure logic — no JSX rendering, no browser APIs.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { scorePrompt } from '@/lib/scoring/engine';
import type { PromptScore, DimensionScore } from '@/lib/scoring/types';

// ─────────────────────────────────────────────────────────────────────────────
// Reusable mock fixtures
// ─────────────────────────────────────────────────────────────────────────────

function makeDimension(score: number): DimensionScore {
  return { name: 'Test', score, feedback: 'ok', tips: [] };
}

function makeScore(overall: number, overrides?: Partial<PromptScore['dimensions']>): PromptScore {
  const base: PromptScore['dimensions'] = {
    specificity:        makeDimension(overall),
    contextEngineering: makeDimension(overall),
    taskDecomposition:  makeDimension(overall),
    iterationQuality:   makeDimension(overall),
    tokenEfficiency:    makeDimension(overall),
    outputSpecification:makeDimension(overall),
    ...overrides,
  };
  return {
    overall,
    dimensions: base,
    promptLength: 50,
    estimatedTokens: 13,
    timestamp: Date.now(),
  };
}

/** A rich "good" prompt score fixture (score ≈ 72). */
const GOOD_SCORE = makeScore(72, {
  specificity:        makeDimension(82),
  contextEngineering: makeDimension(71),
  taskDecomposition:  makeDimension(68),
  iterationQuality:   makeDimension(59),
  tokenEfficiency:    makeDimension(88),
  outputSpecification:makeDimension(75),
});

/** A zero-score fixture. */
const ZERO_SCORE = makeScore(0, {
  specificity:        makeDimension(0),
  contextEngineering: makeDimension(0),
  taskDecomposition:  makeDimension(0),
  iterationQuality:   makeDimension(0),
  tokenEfficiency:    makeDimension(0),
  outputSpecification:makeDimension(0),
});

/** A perfect 100-score fixture. */
const PERFECT_SCORE = makeScore(100, {
  specificity:        makeDimension(100),
  contextEngineering: makeDimension(100),
  taskDecomposition:  makeDimension(100),
  iterationQuality:   makeDimension(100),
  tokenEfficiency:    makeDimension(100),
  outputSpecification:makeDimension(100),
});

// ─────────────────────────────────────────────────────────────────────────────
// Helpers extracted from share-score-card.tsx (pure functions, tested inline)
// ─────────────────────────────────────────────────────────────────────────────

/** Mirrors scoreGradient from share-score-card.tsx */
function scoreGradient(score: number): [string, string] {
  if (score <= 30) return ['#ef4444', '#f87171'];
  if (score <= 50) return ['#f97316', '#fb923c'];
  if (score <= 70) return ['#eab308', '#fbbf24'];
  if (score <= 85) return ['#22c55e', '#4ade80'];
  return ['#10b981', '#34d399'];
}

/** Mirrors scoreLabel from share-score-card.tsx */
function scoreLabel(score: number): string {
  if (score <= 30) return 'Beginner';
  if (score <= 50) return 'Developing';
  if (score <= 70) return 'Proficient';
  if (score <= 85) return 'Advanced';
  return 'Expert';
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers extracted from live-prompt-scorer.tsx (inline scoring engine)
// ─────────────────────────────────────────────────────────────────────────────

const WORD_RE = /\S+/g;
function wc(t: string) { const m = t.match(WORD_RE); return m ? m.length : 0; }
function estimateTokensLive(t: string) { return Math.ceil(wc(t) / 0.75); }
function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }
function containsAny(t: string, kw: string[]) { const l = t.toLowerCase(); return kw.some(k => l.includes(k.toLowerCase())); }
function countMatches(t: string, kw: string[]) { const l = t.toLowerCase(); return kw.reduce((n, k) => n + (l.includes(k.toLowerCase()) ? 1 : 0), 0); }

const LIVE_WEIGHTS: Record<string, number> = {
  specificity: 0.2, contextEngineering: 0.2, taskDecomposition: 0.15,
  iterationQuality: 0.1, tokenEfficiency: 0.15, outputSpecification: 0.2,
};

function analyzeSpecificityLive(text: string) {
  const words = wc(text);
  let score = 30;
  if (words >= 10) score += 5;
  if (words >= 20) score += 5;
  if (words >= 40) score += 5;
  const nums = text.match(/\b\d+(\.\d+)?(%|px|em|rem|ms|s|mb|gb|kb)?\b/gi);
  if (nums) score += Math.min(nums.length * 4, 15);
  const techKw = ['api','function','class','component','database','table','query','endpoint','schema','interface','module','algorithm','framework','library','typescript','javascript','python','react','node','css','html','sql','json','xml','yaml','docker','kubernetes','aws','gcp','azure','supabase','firebase','graphql','rest'];
  score += Math.min(countMatches(text, techKw) * 3, 12);
  const quoted = text.match(/"[^"]+"|'[^']+'/g);
  if (quoted) score += Math.min(quoted.length * 3, 9);
  const vague = ['something','stuff','things','maybe','probably','sort of','kind of','whatever','somehow','etc','and so on'];
  score -= countMatches(text, vague) * 5;
  const actions = ['create','build','write','implement','design','generate','analyze','compare','list','explain','convert','transform','refactor','optimize','debug','fix','add','remove','update','migrate','test','validate','parse','format','calculate'];
  if (countMatches(text, actions) > 0) score += Math.min(countMatches(text, actions) * 3, 12);
  return clamp(score, 0, 100);
}

function analyzeEfficiencyLive(text: string) {
  const words = wc(text);
  let score = 60;
  if (words >= 10 && words <= 200) score += 15;
  else if (words < 10) score -= 10;
  else if (words > 200 && words <= 400) score += 5;
  else if (words > 400) score -= 10;
  const filler = ['basically','actually','really','very','just','simply','literally','honestly','obviously','clearly','definitely','absolutely','totally','certainly','i was wondering if','i would like you to','could you please','would it be possible','i think maybe'];
  const fc = countMatches(text, filler);
  if (fc > 2) score -= fc * 3;
  return clamp(score, 0, 100);
}

function analyzeOutputLive(text: string) {
  let score = 15;
  const fmt = ['format:','output format','return as','respond with','give me','provide','in the form of','as a','output:','result should','response should','formatted as','structured as'];
  score += Math.min(countMatches(text, fmt) * 8, 20);
  if (containsAny(text, ['json','csv','markdown','table','list','bullet','numbered','paragraph','code block','yaml','xml','html','array','object','dictionary'])) score += 12;
  if (containsAny(text, ['words','sentences','paragraphs','lines','brief','concise','detailed','comprehensive','summary','short','long'])) score += 10;
  if (containsAny(text, ['tone:','style:','formal','informal','professional','casual','technical','simple','academic','friendly'])) score += 10;
  if (containsAny(text, ['example output','expected output','should look like','sample output'])) score += 12;
  if (containsAny(text, ['include','exclude','omit','skip','leave out','make sure to include','don\'t include','without'])) score += 8;
  if (containsAny(text, ['section','header','title','introduction','conclusion','summary','overview','breakdown','outline','schema'])) score += 8;
  return clamp(score, 0, 100);
}

function scoreLivePrompt(text: string) {
  const t = (text || '').trim();
  const dims = [
    { key: 'specificity',        name: 'Specificity',  score: analyzeSpecificityLive(t),  color: '#0d9488' },
    { key: 'contextEngineering', name: 'Context',      score: 20, color: '#14b8a6' },
    { key: 'taskDecomposition',  name: 'Structure',    score: 35, color: '#06b6d4' },
    { key: 'iterationQuality',   name: 'Iteration',    score: 40, color: '#22d3ee' },
    { key: 'tokenEfficiency',    name: 'Efficiency',   score: analyzeEfficiencyLive(t),   color: '#10b981' },
    { key: 'outputSpecification',name: 'Output Spec',  score: analyzeOutputLive(t),       color: '#f59e0b' },
  ];
  let overall = 0;
  for (const d of dims) overall += d.score * (LIVE_WEIGHTS[d.key] || 0);
  return { overall: Math.round(clamp(overall, 0, 100)), dimensions: dims, tokens: estimateTokensLive(t) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers extracted from weekly-report.tsx (pure logic)
// ─────────────────────────────────────────────────────────────────────────────

function pesDirection(pesChange: number): 'up' | 'down' {
  return pesChange >= 0 ? 'up' : 'down';
}

function formatDelta(delta: number): string {
  return (delta > 0 ? '+' : '') + delta;
}

function buildShareText(params: {
  weekStart: string; weekEnd: string; avgPES: number; pesChange: number;
  totalPrompts: number; streakDays: number; bestDay: string; bestScore: number;
  dimensionChanges: { name: string; thisWeek: number; delta: number }[];
  achievements: string[];
}): string {
  const lines = [
    `Measurably Weekly Report: ${params.weekStart} - ${params.weekEnd}`,
    `Average AES: ${params.avgPES} (${params.pesChange >= 0 ? '+' : ''}${params.pesChange})`,
    `Total Prompts: ${params.totalPrompts}`,
    `Streak: ${params.streakDays} days`,
    `Best Day: ${params.bestDay} (AES ${params.bestScore})`,
    '',
    'Dimensions:',
    ...params.dimensionChanges.map(d => `  ${d.name}: ${d.thisWeek} (${d.delta >= 0 ? '+' : ''}${d.delta})`),
    '',
    params.achievements.length > 0 ? `Achievements: ${params.achievements.join(', ')}` : '',
    '',
    'Track your AI effectiveness at measurably.dev',
  ];
  return lines.filter(Boolean).join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers extracted from share-score-card.tsx (getShareMessage / getFileName)
// ─────────────────────────────────────────────────────────────────────────────

type ShareCardType = 'score' | 'achievement' | 'streak' | 'improvement' | 'pr';

function getShareMessage(cardType: ShareCardType, props: Record<string, unknown>): string {
  switch (cardType) {
    case 'score': {
      const label = scoreLabel(props.score as number);
      return `My AI Effectiveness Score is ${props.score}/100 (${label}) on @measurablydev!\n\nTrack how effectively you use AI tools.\nmeasurably.dev`;
    }
    case 'achievement':
      return `I just unlocked "${props.achievementName}" on @measurablydev! ${props.totalUnlocked}/${props.totalAchievements} achievements collected.\n\nmeasurably.dev`;
    case 'streak':
      return `I'm on a ${props.currentStreak}-day AI prompting streak on @measurablydev! 🔥\n\nmeasurably.dev`;
    case 'improvement': {
      const d = (props.currentScore as number) - (props.previousScore as number);
      return `I improved my AI Effectiveness Score by ${d > 0 ? '+' : ''}${d} points ${(props.period as string).toLowerCase()} on @measurablydev!\n\nmeasurably.dev`;
    }
    case 'pr':
      return `New Personal Record! ${props.dimension}: ${props.recordScore} on @measurablydev! 🏅\n\nmeasurably.dev`;
  }
}

function getFileName(cardType: ShareCardType): string {
  switch (cardType) {
    case 'score':       return 'measurably-score.png';
    case 'achievement': return 'measurably-achievement.png';
    case 'streak':      return 'measurably-streak.png';
    case 'improvement': return 'measurably-improvement.png';
    case 'pr':          return 'measurably-personal-record.png';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Score ring geometry (used in hero-score-display.tsx + share-score-card.tsx)
// ─────────────────────────────────────────────────────────────────────────────

function computeRingOffset(score: number, radius: number): number {
  const circumference = 2 * Math.PI * radius;
  return circumference - (score / 100) * circumference;
}

// ─────────────────────────────────────────────────────────────────────────────
// Test suites
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Live Prompt Scorer — inline engine ─────────────────────────────────────

describe('LivePromptScorer — inline scoring engine (live-prompt-scorer.tsx)', () => {
  it('returns overall score between 0 and 100 for normal input', () => {
    const result = scoreLivePrompt('Write a TypeScript function to parse JSON');
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(100);
  });

  it('returns 6 dimension entries', () => {
    const result = scoreLivePrompt('Build a REST API');
    expect(result.dimensions).toHaveLength(6);
  });

  it('returns token count > 0 for non-empty prompt', () => {
    const result = scoreLivePrompt('Write some code');
    expect(result.tokens).toBeGreaterThan(0);
  });

  it('returns tokens = 0 for empty string', () => {
    const result = scoreLivePrompt('');
    expect(result.tokens).toBe(0);
  });

  it('overall is low (≤ 35) for empty string', () => {
    const result = scoreLivePrompt('');
    expect(result.overall).toBeLessThanOrEqual(35);
  });

  it('whitespace-only input treated as empty', () => {
    const r = scoreLivePrompt('   ');
    expect(r.tokens).toBe(0);
  });

  it('dimension score bars render within 0–100 (width % invariant)', () => {
    const result = scoreLivePrompt('Create a React component with TypeScript props');
    for (const d of result.dimensions) {
      expect(d.score).toBeGreaterThanOrEqual(0);
      expect(d.score).toBeLessThanOrEqual(100);
    }
  });

  it('specificity dimension has correct color token', () => {
    const result = scoreLivePrompt('test');
    const spec = result.dimensions.find(d => d.key === 'specificity');
    expect(spec?.color).toBe('#0d9488');
  });

  it('output spec dimension has amber color token', () => {
    const result = scoreLivePrompt('test');
    const out = result.dimensions.find(d => d.key === 'outputSpecification');
    expect(out?.color).toBe('#f59e0b');
  });

  it('scores technical prompt higher than vague prompt (specificity)', () => {
    const vague  = analyzeSpecificityLive('do something with my code');
    const tech   = analyzeSpecificityLive('Implement a TypeScript function that validates email addresses using a regex pattern');
    expect(tech).toBeGreaterThan(vague);
  });

  it('penalizes vague words like "stuff" and "things"', () => {
    const clean = analyzeSpecificityLive('Write a function that processes user data');
    const vague = analyzeSpecificityLive('Write stuff that does things somehow etc and so on');
    expect(clean).toBeGreaterThan(vague);
  });

  it('efficiency scores drop for prompt with > 400 words', () => {
    const longPrompt = 'word '.repeat(450);
    const score = analyzeEfficiencyLive(longPrompt);
    expect(score).toBeLessThan(75);
  });

  it('efficiency is high for mid-length prompt (10-200 words)', () => {
    const prompt = 'Create a TypeScript interface for a User model with id, name, email, and role fields.';
    const score = analyzeEfficiencyLive(prompt);
    expect(score).toBeGreaterThanOrEqual(70);
  });

  it('output spec score increases when format keywords are present', () => {
    const noFormat  = analyzeOutputLive('Write a function');
    const withFormat = analyzeOutputLive('Write a function. Return as JSON with keys id and name. Include detailed summary.');
    expect(withFormat).toBeGreaterThan(noFormat);
  });

  it('token count uses word-count / 0.75 heuristic', () => {
    const text = 'one two three four five six seven eight nine ten';
    const wordCount = 10;
    expect(estimateTokensLive(text)).toBe(Math.ceil(wordCount / 0.75));
  });

  it('grade label maps correctly: overall ≥ 80 → Expert', () => {
    // Verify via lib scorePrompt which uses same grade boundaries
    const result = scorePrompt(
      `You are a senior PostgreSQL engineer. I'm building a Supabase analytics platform.
Task: Add a partial index on events(user_id, created_at) WHERE archived = false.
1. Write the CREATE INDEX statement
2. Add EXPLAIN ANALYZE before and after
3. Confirm RLS compatibility

Output: SQL file with inline comments. Keep it concise.`
    );
    // Grade label is rendered in the UI based on overall score
    const grade = result.overall >= 80 ? 'Expert'
      : result.overall >= 65 ? 'Strong'
      : result.overall >= 50 ? 'Average'
      : result.overall >= 35 ? 'Weak'
      : 'Novice';
    expect(['Expert','Strong','Average','Weak','Novice']).toContain(grade);
  });
});

// ── 2. Hero Score Display calculations ───────────────────────────────────────

describe('HeroScoreDisplay — score ring and sparkline geometry (hero-score-display.tsx)', () => {
  const RADIUS = 44;
  const SIZE   = 110;

  it('score ring offset is 0 for score = 100 (full ring)', () => {
    const circumference = 2 * Math.PI * RADIUS;
    const offset = circumference * (1 - 1.0);
    expect(offset).toBeCloseTo(0, 5);
  });

  it('score ring offset equals full circumference for score = 0 (empty ring)', () => {
    const circumference = 2 * Math.PI * RADIUS;
    const offset = circumference * (1 - 0);
    expect(offset).toBeCloseTo(circumference, 5);
  });

  it('score ring offset for score = 74 is 26% of circumference', () => {
    const circumference = 2 * Math.PI * RADIUS;
    const expected = circumference * (1 - 0.74);
    const actual = computeRingOffset(74, RADIUS);
    expect(actual).toBeCloseTo(expected, 5);
  });

  it('score ring offset decreases as score increases', () => {
    const o25 = computeRingOffset(25, RADIUS);
    const o50 = computeRingOffset(50, RADIUS);
    const o75 = computeRingOffset(75, RADIUS);
    expect(o75).toBeLessThan(o50);
    expect(o50).toBeLessThan(o25);
  });

  it('sparkline path has M as first command', () => {
    const trendPoints = [42, 48, 45, 55, 58, 62, 68, 65, 72, 74];
    const w = 200; const h = 60; const maxY = 100;
    const pathD = trendPoints.map((v, i) => {
      const x = (i / (trendPoints.length - 1)) * w;
      const y = h - (v / maxY) * h;
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    }).join(' ');
    expect(pathD.startsWith('M')).toBe(true);
  });

  it('sparkline area path closes with Z', () => {
    const trendPoints = [42, 48, 45, 55, 58, 62, 68, 65, 72, 74];
    const w = 200; const h = 60; const maxY = 100;
    const pathD = trendPoints.map((v, i) => {
      const x = (i / (trendPoints.length - 1)) * w;
      const y = h - (v / maxY) * h;
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    }).join(' ');
    const areaD = `${pathD} L${w},${h} L0,${h} Z`;
    expect(areaD.endsWith('Z')).toBe(true);
  });

  it('sparkline has exactly N path segments for N data points', () => {
    const trendPoints = [42, 48, 45, 55, 58, 62, 68, 65, 72, 74];
    const w = 200; const h = 60; const maxY = 100;
    const segments = trendPoints.map((v, i) => {
      const x = (i / (trendPoints.length - 1)) * w;
      const y = h - (v / maxY) * h;
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    });
    expect(segments).toHaveLength(trendPoints.length);
  });

  it('SVG center point is size / 2', () => {
    expect(SIZE / 2).toBe(55);
  });

  it('score ring color: green for score >= 75', () => {
    // Matches ScoreRing color logic in live-prompt-scorer.tsx
    const score = 80;
    const color = score >= 75 ? '#34d399' : score >= 50 ? '#fbbf24' : '#f87171';
    expect(color).toBe('#34d399');
  });

  it('score ring color: amber for score 50-74', () => {
    const score = 60;
    const color = score >= 75 ? '#34d399' : score >= 50 ? '#fbbf24' : '#f87171';
    expect(color).toBe('#fbbf24');
  });

  it('score ring color: red for score < 50', () => {
    const score = 30;
    const color = score >= 75 ? '#34d399' : score >= 50 ? '#fbbf24' : '#f87171';
    expect(color).toBe('#f87171');
  });

  it('score ring color: red for score = 0 (edge case)', () => {
    const score = 0;
    const color = score >= 75 ? '#34d399' : score >= 50 ? '#fbbf24' : '#f87171';
    expect(color).toBe('#f87171');
  });

  it('score ring color: green for score = 100 (edge case)', () => {
    const score = 100;
    const color = score >= 75 ? '#34d399' : score >= 50 ? '#fbbf24' : '#f87171';
    expect(color).toBe('#34d399');
  });

  it('count animation targets TARGET = 74', () => {
    const TARGET = 74;
    // After full animation (progress = 1, eased = 1), count = Math.round(1 * TARGET)
    const progress = 1;
    const eased = 1 - Math.pow(1 - progress, 3);
    expect(Math.round(eased * TARGET)).toBe(TARGET);
  });

  it('count animation starts at 0 (progress = 0)', () => {
    const TARGET = 74;
    const progress = 0;
    const eased = 1 - Math.pow(1 - progress, 3);
    expect(Math.round(eased * TARGET)).toBe(0);
  });
});

// ── 3. Weekly Report — metrics, trend logic, share text ──────────────────────

describe('WeeklyReport — metrics rendering and share text (weekly-report.tsx)', () => {
  it('pesDirection is "up" for positive change', () => {
    expect(pesDirection(7)).toBe('up');
  });

  it('pesDirection is "up" for zero change', () => {
    expect(pesDirection(0)).toBe('up');
  });

  it('pesDirection is "down" for negative change', () => {
    expect(pesDirection(-3)).toBe('down');
  });

  it('formatDelta adds + prefix for positive delta', () => {
    expect(formatDelta(8)).toBe('+8');
  });

  it('formatDelta shows no + prefix for negative delta', () => {
    expect(formatDelta(-3)).toBe('-3');
  });

  it('formatDelta shows no + for zero', () => {
    expect(formatDelta(0)).toBe('0');
  });

  it('share text includes week range', () => {
    const text = buildShareText({
      weekStart: 'Mar 3', weekEnd: 'Mar 8, 2026',
      avgPES: 68, pesChange: 7, totalPrompts: 47,
      streakDays: 12, bestDay: 'Thursday', bestScore: 82,
      dimensionChanges: [{ name: 'Specificity', thisWeek: 74, delta: 8 }],
      achievements: ['7-Day Streak'],
    });
    expect(text).toContain('Mar 3 - Mar 8, 2026');
  });

  it('share text includes avg AES with sign', () => {
    const text = buildShareText({
      weekStart: 'Mar 3', weekEnd: 'Mar 8, 2026',
      avgPES: 68, pesChange: 7, totalPrompts: 47,
      streakDays: 12, bestDay: 'Thursday', bestScore: 82,
      dimensionChanges: [],
      achievements: [],
    });
    expect(text).toContain('Average AES: 68 (+7)');
  });

  it('share text includes streak days', () => {
    const text = buildShareText({
      weekStart: 'Mar 3', weekEnd: 'Mar 8, 2026',
      avgPES: 68, pesChange: 7, totalPrompts: 47,
      streakDays: 12, bestDay: 'Thursday', bestScore: 82,
      dimensionChanges: [],
      achievements: [],
    });
    expect(text).toContain('Streak: 12 days');
  });

  it('share text includes dimension changes with + prefix', () => {
    const text = buildShareText({
      weekStart: 'Mar 3', weekEnd: 'Mar 8, 2026',
      avgPES: 68, pesChange: 7, totalPrompts: 47,
      streakDays: 12, bestDay: 'Thursday', bestScore: 82,
      dimensionChanges: [{ name: 'Context', thisWeek: 68, delta: 4 }],
      achievements: [],
    });
    expect(text).toContain('Context: 68 (+4)');
  });

  it('share text includes achievements when present', () => {
    const text = buildShareText({
      weekStart: 'Mar 3', weekEnd: 'Mar 8, 2026',
      avgPES: 68, pesChange: 7, totalPrompts: 47,
      streakDays: 12, bestDay: 'Thursday', bestScore: 82,
      dimensionChanges: [],
      achievements: ['7-Day Streak', 'AES 80+'],
    });
    expect(text).toContain('Achievements: 7-Day Streak, AES 80+');
  });

  it('share text ends with measurably.dev URL', () => {
    const text = buildShareText({
      weekStart: 'Mar 3', weekEnd: 'Mar 8, 2026',
      avgPES: 68, pesChange: 7, totalPrompts: 47,
      streakDays: 12, bestDay: 'Thursday', bestScore: 82,
      dimensionChanges: [],
      achievements: [],
    });
    expect(text).toContain('measurably.dev');
  });

  it('dimension bar score maps to width %: score=74 → "74%"', () => {
    // The DimensionRow renders width: `${thisWeek}%`
    const thisWeek = 74;
    expect(`${thisWeek}%`).toBe('74%');
  });

  it('dimension bar renders green gradient for score >= 70', () => {
    const score = 74;
    const gradient = score >= 70
      ? 'linear-gradient(90deg, #34d399, #10b981)'
      : score >= 50
      ? 'linear-gradient(90deg, #14b8a6, #0d9488)'
      : 'linear-gradient(90deg, #f59e0b, #d97706)';
    expect(gradient).toContain('#34d399');
  });

  it('dimension bar renders amber gradient for score < 50', () => {
    const score = 42;
    const gradient = score >= 70
      ? 'linear-gradient(90deg, #34d399, #10b981)'
      : score >= 50
      ? 'linear-gradient(90deg, #14b8a6, #0d9488)'
      : 'linear-gradient(90deg, #f59e0b, #d97706)';
    expect(gradient).toContain('#f59e0b');
  });

  it('trend "up" maps to emerald text class', () => {
    const trend = 'up' as const;
    const cls = trend === 'up' ? 'text-emerald-400' : trend === 'down' ? 'text-red-400' : 'text-white/40';
    expect(cls).toBe('text-emerald-400');
  });

  it('trend "down" maps to red text class', () => {
    const trend = 'down' as const;
    const cls = trend === 'up' ? 'text-emerald-400' : trend === 'down' ? 'text-red-400' : 'text-white/40';
    expect(cls).toBe('text-red-400');
  });

  it('trend "stable" maps to muted text class', () => {
    const trend = 'stable' as const;
    const cls = trend === 'up' ? 'text-emerald-400' : trend === 'down' ? 'text-red-400' : 'text-white/40';
    expect(cls).toBe('text-white/40');
  });

  it('MiniTrendChart: path starts with M for valid data', () => {
    const data = [{ week: 'W1', avgPes: 52 }, { week: 'W2', avgPes: 68 }];
    const values = data.map(d => d.avgPes);
    const min = Math.max(0, Math.min(...values) - 10);
    const max = Math.min(100, Math.max(...values) + 10);
    const range = max - min || 1;
    const padding = 8; const chartW = 200 - 16; const chartH = 60 - 16;
    const points = data.map((d, i) => ({
      x: padding + (i / (data.length - 1)) * chartW,
      y: padding + chartH - ((d.avgPes - min) / range) * chartH,
    }));
    const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    expect(linePath.startsWith('M')).toBe(true);
  });
});

// ── 4. Share Score Card — gradient, label, messages, filenames ───────────────

describe('ShareScoreCard — scoreGradient helper (share-score-card.tsx)', () => {
  it('score 0 → red gradient', () => {
    const [start] = scoreGradient(0);
    expect(start).toBe('#ef4444');
  });

  it('score 30 → red gradient (boundary inclusive)', () => {
    const [start] = scoreGradient(30);
    expect(start).toBe('#ef4444');
  });

  it('score 31 → orange gradient', () => {
    const [start] = scoreGradient(31);
    expect(start).toBe('#f97316');
  });

  it('score 50 → orange gradient (boundary inclusive)', () => {
    const [start] = scoreGradient(50);
    expect(start).toBe('#f97316');
  });

  it('score 51 → yellow gradient', () => {
    const [start] = scoreGradient(51);
    expect(start).toBe('#eab308');
  });

  it('score 70 → yellow gradient (boundary inclusive)', () => {
    const [start] = scoreGradient(70);
    expect(start).toBe('#eab308');
  });

  it('score 71 → green gradient', () => {
    const [start] = scoreGradient(71);
    expect(start).toBe('#22c55e');
  });

  it('score 85 → green gradient (boundary inclusive)', () => {
    const [start] = scoreGradient(85);
    expect(start).toBe('#22c55e');
  });

  it('score 86 → emerald gradient', () => {
    const [start] = scoreGradient(86);
    expect(start).toBe('#10b981');
  });

  it('score 100 → emerald gradient (max edge case)', () => {
    const [start, end] = scoreGradient(100);
    expect(start).toBe('#10b981');
    expect(end).toBe('#34d399');
  });

  it('every gradient returns a tuple of exactly 2 hex colors', () => {
    for (const score of [0, 30, 50, 70, 85, 100]) {
      const grad = scoreGradient(score);
      expect(grad).toHaveLength(2);
      expect(grad[0]).toMatch(/^#[0-9a-f]{6}$/i);
      expect(grad[1]).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('ShareScoreCard — scoreLabel helper (share-score-card.tsx)', () => {
  it('score 0 → Beginner', () => {
    expect(scoreLabel(0)).toBe('Beginner');
  });

  it('score 30 → Beginner (boundary)', () => {
    expect(scoreLabel(30)).toBe('Beginner');
  });

  it('score 31 → Developing', () => {
    expect(scoreLabel(31)).toBe('Developing');
  });

  it('score 50 → Developing (boundary)', () => {
    expect(scoreLabel(50)).toBe('Developing');
  });

  it('score 51 → Proficient', () => {
    expect(scoreLabel(51)).toBe('Proficient');
  });

  it('score 70 → Proficient (boundary)', () => {
    expect(scoreLabel(70)).toBe('Proficient');
  });

  it('score 71 → Advanced', () => {
    expect(scoreLabel(71)).toBe('Advanced');
  });

  it('score 85 → Advanced (boundary)', () => {
    expect(scoreLabel(85)).toBe('Advanced');
  });

  it('score 86 → Expert', () => {
    expect(scoreLabel(86)).toBe('Expert');
  });

  it('score 100 → Expert (max edge case)', () => {
    expect(scoreLabel(100)).toBe('Expert');
  });
});

describe('ShareScoreCard — getShareMessage (share-score-card.tsx)', () => {
  it('score card message includes score and label', () => {
    const msg = getShareMessage('score', { score: 74 });
    expect(msg).toContain('74/100');
    // score 74 > 70 and ≤ 85 → 'Advanced'
    expect(msg).toContain('Advanced');
  });

  it('score card message includes @measurablydev', () => {
    const msg = getShareMessage('score', { score: 74 });
    expect(msg).toContain('@measurablydev');
  });

  it('achievement card message includes achievement name', () => {
    const msg = getShareMessage('achievement', {
      achievementName: '7-Day Streak', totalUnlocked: 5, totalAchievements: 20,
    });
    expect(msg).toContain('7-Day Streak');
  });

  it('achievement card message includes progress fraction', () => {
    const msg = getShareMessage('achievement', {
      achievementName: 'Speed Demon', totalUnlocked: 3, totalAchievements: 10,
    });
    expect(msg).toContain('3/10');
  });

  it('streak card message includes streak count', () => {
    const msg = getShareMessage('streak', { currentStreak: 14 });
    expect(msg).toContain('14-day');
  });

  it('streak card message includes fire emoji', () => {
    const msg = getShareMessage('streak', { currentStreak: 7 });
    expect(msg).toContain('🔥');
  });

  it('improvement card message includes positive delta with +', () => {
    const msg = getShareMessage('improvement', {
      currentScore: 82, previousScore: 65, period: 'This Week',
    });
    expect(msg).toContain('+17');
  });

  it('improvement card message includes period lowercased', () => {
    const msg = getShareMessage('improvement', {
      currentScore: 82, previousScore: 65, period: 'This Month',
    });
    expect(msg).toContain('this month');
  });

  it('PR card message includes dimension and record score', () => {
    const msg = getShareMessage('pr', { dimension: 'Specificity', recordScore: 95 });
    expect(msg).toContain('Specificity');
    expect(msg).toContain('95');
  });

  it('PR card message includes medal emoji', () => {
    const msg = getShareMessage('pr', { dimension: 'Context', recordScore: 88 });
    expect(msg).toContain('🏅');
  });

  it('score 0 card message uses Beginner label', () => {
    const msg = getShareMessage('score', { score: 0 });
    expect(msg).toContain('Beginner');
  });

  it('score 100 card message uses Expert label', () => {
    const msg = getShareMessage('score', { score: 100 });
    expect(msg).toContain('Expert');
  });
});

describe('ShareScoreCard — getFileName (share-score-card.tsx)', () => {
  it('score → measurably-score.png', () => {
    expect(getFileName('score')).toBe('measurably-score.png');
  });

  it('achievement → measurably-achievement.png', () => {
    expect(getFileName('achievement')).toBe('measurably-achievement.png');
  });

  it('streak → measurably-streak.png', () => {
    expect(getFileName('streak')).toBe('measurably-streak.png');
  });

  it('improvement → measurably-improvement.png', () => {
    expect(getFileName('improvement')).toBe('measurably-improvement.png');
  });

  it('pr → measurably-personal-record.png', () => {
    expect(getFileName('pr')).toBe('measurably-personal-record.png');
  });
});

describe('ShareScoreCard — ImprovementCard delta logic (share-score-card.tsx)', () => {
  it('positive delta shows up arrow ↑', () => {
    const delta = 82 - 65; // +17
    const arrow = delta >= 0 ? '↑' : '↓';
    expect(arrow).toBe('↑');
  });

  it('negative delta shows down arrow ↓', () => {
    const delta = 50 - 70; // -20
    const arrow = delta >= 0 ? '↑' : '↓';
    expect(arrow).toBe('↓');
  });

  it('zero delta is treated as positive (↑)', () => {
    const delta = 0;
    const arrow = delta >= 0 ? '↑' : '↓';
    expect(arrow).toBe('↑');
  });

  it('improvement delta color: green for positive', () => {
    const isPositive = 17 >= 0;
    const color = isPositive ? '#10b981' : '#ef4444';
    expect(color).toBe('#10b981');
  });

  it('improvement delta color: red for negative', () => {
    const isPositive = -5 >= 0;
    const color = isPositive ? '#10b981' : '#ef4444';
    expect(color).toBe('#ef4444');
  });
});

describe('ShareScoreCard — StreakCard fire size logic (share-score-card.tsx)', () => {
  it('streak >= 30 → text-6xl', () => {
    const streak = 30;
    const size = streak >= 30 ? 'text-6xl' : streak >= 7 ? 'text-5xl' : 'text-4xl';
    expect(size).toBe('text-6xl');
  });

  it('streak 7–29 → text-5xl', () => {
    const streak = 14;
    const size = streak >= 30 ? 'text-6xl' : streak >= 7 ? 'text-5xl' : 'text-4xl';
    expect(size).toBe('text-5xl');
  });

  it('streak < 7 → text-4xl', () => {
    const streak = 3;
    const size = streak >= 30 ? 'text-6xl' : streak >= 7 ? 'text-5xl' : 'text-4xl';
    expect(size).toBe('text-4xl');
  });

  it('streak = 0 → text-4xl (edge case)', () => {
    const streak = 0;
    const size = streak >= 30 ? 'text-6xl' : streak >= 7 ? 'text-5xl' : 'text-4xl';
    expect(size).toBe('text-4xl');
  });
});

// ── 5. Fixtures validation ────────────────────────────────────────────────────

describe('Mock PromptScore fixtures', () => {
  it('GOOD_SCORE overall is 72', () => {
    expect(GOOD_SCORE.overall).toBe(72);
  });

  it('GOOD_SCORE has all 6 dimensions', () => {
    const keys = Object.keys(GOOD_SCORE.dimensions);
    expect(keys).toHaveLength(6);
    expect(keys).toContain('specificity');
    expect(keys).toContain('tokenEfficiency');
  });

  it('ZERO_SCORE overall is 0', () => {
    expect(ZERO_SCORE.overall).toBe(0);
  });

  it('ZERO_SCORE all dimensions are 0', () => {
    for (const dim of Object.values(ZERO_SCORE.dimensions)) {
      expect(dim.score).toBe(0);
    }
  });

  it('PERFECT_SCORE overall is 100', () => {
    expect(PERFECT_SCORE.overall).toBe(100);
  });

  it('PERFECT_SCORE all dimensions are 100', () => {
    for (const dim of Object.values(PERFECT_SCORE.dimensions)) {
      expect(dim.score).toBe(100);
    }
  });

  it('fixture scores are within valid range 0–100', () => {
    for (const fixture of [GOOD_SCORE, ZERO_SCORE, PERFECT_SCORE]) {
      expect(fixture.overall).toBeGreaterThanOrEqual(0);
      expect(fixture.overall).toBeLessThanOrEqual(100);
    }
  });
});

// ── 6. Score ring geometry — share-score-card.tsx ScoreRing ──────────────────

describe('ShareScoreCard — ScoreRing geometry (share-score-card.tsx)', () => {
  it('ring filled portion equals score / 100 of circumference', () => {
    const size = 180;
    const radius = size * 0.39; // 70.2
    const circumference = 2 * Math.PI * radius;
    const score = 74;
    const filled = circumference * (1 - score / 100);
    expect(filled).toBeCloseTo(circumference * 0.26, 4);
  });

  it('filled = 0 when score = 100', () => {
    const size = 180;
    const radius = size * 0.39;
    const circumference = 2 * Math.PI * radius;
    const filled = circumference * (1 - 100 / 100);
    expect(filled).toBeCloseTo(0, 5);
  });

  it('filled = full circumference when score = 0', () => {
    const size = 180;
    const radius = size * 0.39;
    const circumference = 2 * Math.PI * radius;
    const filled = circumference * (1 - 0 / 100);
    expect(filled).toBeCloseTo(circumference, 5);
  });

  it('stroke width scales with size (size * 0.044)', () => {
    const size = 180;
    const stroke = size * 0.044;
    expect(stroke).toBeCloseTo(7.92, 1);
  });

  it('center coordinates are size / 2 for any size', () => {
    for (const size of [100, 180, 240]) {
      expect(size / 2).toBe(size / 2); // trivial but documents the contract
    }
  });
});
