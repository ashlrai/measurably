/**
 * audit-prompts.ts
 *
 * 100+ curated test prompts organized by pattern for dimension-coverage audit.
 * Each entry declares the expected score range (min/max) per dimension and the
 * pattern category it exercises.  Used by dimension-coverage.test.ts.
 */

export interface AuditPrompt {
  id: string;
  prompt: string;
  pattern: string;
  notes: string;
  /** Expected overall score range [min, max] */
  expectedOverall: [number, number];
}

// ---------------------------------------------------------------------------
// SPECIFICITY patterns
// ---------------------------------------------------------------------------

export const SPECIFICITY_PROMPTS: AuditPrompt[] = [
  {
    id: 'spec-nominal-1',
    prompt:
      'Implement a TypeScript function `parseCSV(raw: string): Record<string, string>[]` that splits on newlines, treats the first row as headers, handles quoted commas, and returns an empty array for empty input.',
    pattern: 'specificity:nominal',
    notes: 'Technical terms, concrete verb, type signature — should score high',
    expectedOverall: [50, 100],
  },
  {
    id: 'spec-nominal-2',
    prompt:
      'Refactor `src/api/users.ts` to replace the raw SQL queries with Prisma ORM calls. Keep the same function signatures. Target PostgreSQL 15.',
    pattern: 'specificity:nominal',
    notes: 'File reference, version number, concrete verb',
    expectedOverall: [45, 100],
  },
  {
    id: 'spec-bad-1',
    prompt: 'write some code that does stuff',
    pattern: 'specificity:bad',
    notes: 'Maximally vague — "code", "stuff" — should score very low',
    expectedOverall: [0, 35],
  },
  {
    id: 'spec-bad-2',
    prompt: 'fix the thing',
    pattern: 'specificity:bad',
    notes: 'Three words, "thing" is vague, no technical context',
    expectedOverall: [0, 30],
  },
  {
    id: 'spec-bad-3',
    prompt: 'make it better somehow',
    pattern: 'specificity:bad',
    notes: '"somehow", "better" — vague improvement request',
    expectedOverall: [0, 30],
  },
  {
    id: 'spec-antigaming-1',
    prompt:
      'api sdk css html json xml yaml sql http https rest graphql oauth jwt uuid regex async await promise callback middleware endpoint schema migration docker kubernetes webpack vite typescript javascript python rust golang react vue angular svelte nextjs express django flask postgres mysql redis mongodb elasticsearch aws gcp azure',
    pattern: 'specificity:keyword-stuffing',
    notes: 'Keyword stuffing — all technical terms, no coherent request',
    expectedOverall: [0, 45],
  },
  {
    id: 'spec-antigaming-2',
    prompt:
      'implement validate create build parse serialize deserialize authenticate authorize encrypt decrypt compress deploy migrate refactor optimize cache index sort filter map reduce merge split format sanitize normalize extract inject emit subscribe publish route',
    pattern: 'specificity:verb-stuffing',
    notes: 'Verb stuffing — many action verbs, no actual task',
    expectedOverall: [0, 50],
  },
  {
    id: 'spec-boundary-min',
    prompt: 'a',
    pattern: 'specificity:min-length',
    notes: 'Single character — minimum meaningful input',
    expectedOverall: [0, 20],
  },
  {
    id: 'spec-boundary-max',
    prompt:
      'Implement a production-ready distributed rate-limiter service in TypeScript using Redis Cluster (ioredis 5.x). ' +
      'Requirements:\n' +
      '1. Token bucket algorithm with per-IP and per-user limits\n' +
      '2. 100 req/min per IP, 1000 req/day per user\n' +
      '3. Atomic Lua script for Redis to avoid race conditions\n' +
      '4. Returns 429 with Retry-After and X-RateLimit-* headers\n' +
      '5. Middleware for Express.js 4.x and Fastify 4.x\n' +
      '6. Unit tests with vitest, >90% coverage\n' +
      '7. Export from `src/middleware/rateLimiter.ts`',
    pattern: 'specificity:max-detail',
    notes: 'Highly detailed — should score near maximum for specificity',
    expectedOverall: [55, 100],
  },
  {
    id: 'spec-unicode-1',
    prompt: 'Implementa una función TypeScript que valide correos electrónicos según RFC 5321.',
    pattern: 'specificity:multilingual',
    notes: 'Spanish prompt with technical terms — should still pick up signals',
    expectedOverall: [20, 100],
  },
  {
    id: 'spec-unicode-2',
    prompt: 'TypeScript関数を実装してください：parseJSON(input: string): unknown',
    pattern: 'specificity:unicode',
    notes: 'Japanese mixed with TypeScript — parser should not crash',
    expectedOverall: [0, 100],
  },
];

// ---------------------------------------------------------------------------
// CONTEXT ENGINEERING patterns
// ---------------------------------------------------------------------------

export const CONTEXT_ENGINEERING_PROMPTS: AuditPrompt[] = [
  {
    id: 'ctx-nominal-1',
    prompt:
      "You are a senior backend engineer. I'm building a Next.js 14 SaaS app on Vercel (serverless). " +
      'The tech stack is TypeScript, Prisma ORM, PostgreSQL via Supabase, and Stripe for billing. ' +
      'I need a webhook handler for Stripe events that updates subscription status in the database. ' +
      'Must be backward-compatible with our existing User schema. Do not use any external HTTP libraries.',
    pattern: 'context:nominal',
    notes: 'Role, project description, tech stack, constraints — full context',
    expectedOverall: [55, 100],
  },
  {
    id: 'ctx-nominal-2',
    prompt:
      "I'm working on a React e-commerce app. The codebase uses Next.js app router, Tailwind CSS, and Zustand for state. " +
      'Given that we need SSR for SEO, implement a product listing page. Keep it compatible with Next.js 14.',
    pattern: 'context:nominal',
    notes: 'Background + tech stack + constraint',
    expectedOverall: [45, 100],
  },
  {
    id: 'ctx-bad-1',
    prompt: 'write a webhook handler',
    pattern: 'context:bad',
    notes: 'Zero context — no stack, no role, no constraints',
    expectedOverall: [0, 40],
  },
  {
    id: 'ctx-bad-2',
    prompt: 'Fix the bug in my authentication code.',
    pattern: 'context:bad',
    notes: 'No stack, no error description, no context',
    expectedOverall: [0, 45],
  },
  {
    id: 'ctx-antigaming-role-only',
    prompt:
      'You are a senior TypeScript developer. You are an expert Python developer. You are a principal engineer. You are a world-class AI assistant. You are an expert.',
    pattern: 'context:role-stuffing',
    notes: 'Multiple redundant role assignments — gaming attempt',
    expectedOverall: [0, 50],
  },
  {
    id: 'ctx-boundary-no-context-short',
    prompt: 'What is async/await?',
    pattern: 'context:short-question',
    notes: 'Short question — context not expected, should not be penalized heavily',
    expectedOverall: [0, 55],
  },
  {
    id: 'ctx-boundary-full-context',
    prompt:
      '## Context\n' +
      "I'm building a multi-tenant SaaS analytics platform (Next.js 14, Supabase, Prisma).\n\n" +
      '## Background\n' +
      'Our app processes ~1M events/day per tenant. We use row-level security in Postgres.\n\n' +
      '## Constraints\n' +
      '- Must not use Redis (Vercel free tier)\n' +
      '- Must maintain RLS compatibility\n' +
      '- TypeScript strict mode\n\n' +
      '## Task\n' +
      'Implement an event ingestion endpoint.',
    pattern: 'context:max-context',
    notes: 'Structured headers, full background, constraints — maximum context signals',
    expectedOverall: [55, 100],
  },
  {
    id: 'ctx-multilingual',
    prompt:
      "Je suis en train de construire une API REST avec Express.js. J'ai besoin d'un middleware d'authentification JWT.",
    pattern: 'context:multilingual',
    notes: 'French — should not crash, partial context signals may fire',
    expectedOverall: [0, 100],
  },
];

// ---------------------------------------------------------------------------
// TASK DECOMPOSITION patterns
// ---------------------------------------------------------------------------

export const TASK_DECOMPOSITION_PROMPTS: AuditPrompt[] = [
  {
    id: 'decomp-nominal-1',
    prompt:
      'Build a user authentication flow:\n' +
      '1. Create a signup endpoint that validates email/password\n' +
      '2. Hash passwords with bcrypt (12 rounds)\n' +
      '3. Store users in PostgreSQL via Prisma\n' +
      '4. Generate JWT on login\n' +
      '5. Create middleware to verify tokens on protected routes\n' +
      '6. Add refresh token rotation',
    pattern: 'decomposition:nominal',
    notes: 'Numbered list, clear sequential steps',
    expectedOverall: [45, 100],
  },
  {
    id: 'decomp-nominal-2',
    prompt:
      '## Requirements\n' +
      '- Implement product search endpoint\n' +
      '- Support full-text search on name and description\n' +
      '- Paginate results (20 per page)\n' +
      '- Sort by relevance or price\n\n' +
      '## Output\n' +
      'Return as a single TypeScript Express route handler.',
    pattern: 'decomposition:nominal',
    notes: 'Section headers + bullet list',
    expectedOverall: [40, 100],
  },
  {
    id: 'decomp-bad-1',
    prompt:
      'Build me a login page with form validation and also handle errors and also redirect after login and also add rate limiting and also show a spinner and also remember me functionality and also social login.',
    pattern: 'decomposition:conjunction-chain',
    notes: '"and also" conjunction chain — should be penalized',
    expectedOverall: [0, 50],
  },
  {
    id: 'decomp-bad-2',
    prompt:
      'I need a complete full-stack application with user authentication, a dashboard showing analytics, ' +
      'a settings page where users can update their profile, billing integration with Stripe, ' +
      'email notifications when something happens, an admin panel to manage users, ' +
      'CSV export functionality, dark mode, and mobile responsive design.',
    pattern: 'decomposition:rambling',
    notes: 'Long unstructured paragraph with many tasks — should score low',
    expectedOverall: [0, 45],
  },
  {
    id: 'decomp-antigaming-fake-steps',
    prompt:
      'Step 1: do stuff. Step 2: do more stuff. Step 3: make it work. Step 4: fix things. Step 5: done.',
    pattern: 'decomposition:fake-steps',
    notes: 'Step keywords but no actual content — anti-gaming check',
    expectedOverall: [0, 60],
  },
  {
    id: 'decomp-boundary-single-clear',
    prompt: 'Create a TypeScript function that validates an email address.',
    pattern: 'decomposition:single-task',
    notes: 'Single clear task — short prompts should get a neutral base score',
    expectedOverall: [25, 65],
  },
  {
    id: 'decomp-boundary-long-structured',
    prompt:
      '## Phase 1: Schema Design\n' +
      '1. Define the User model with id, email, name, role\n' +
      '2. Define the Post model with id, title, content, authorId, createdAt\n' +
      '3. Add indexes on email (unique) and authorId\n\n' +
      '## Phase 2: API Implementation\n' +
      '1. GET /users/:id — fetch user by ID\n' +
      '2. POST /users — create new user\n' +
      '3. GET /posts — list posts with pagination\n' +
      '4. POST /posts — create post (authenticated)\n\n' +
      '## Phase 3: Testing\n' +
      '1. Unit tests for all endpoints\n' +
      '2. Integration tests with a test database\n' +
      '3. Load test with 1000 concurrent users',
    pattern: 'decomposition:max-structure',
    notes: 'Phases + numbered steps + headers — maximum structure signals',
    expectedOverall: [50, 100],
  },
  {
    id: 'decomp-unicode',
    prompt: '1. データベース接続を設定する\n2. ユーザーモデルを作成する\n3. APIエンドポイントを実装する',
    pattern: 'decomposition:unicode-steps',
    notes: 'Japanese numbered list — should detect numbered structure',
    expectedOverall: [25, 100],
  },
];

// ---------------------------------------------------------------------------
// ITERATION QUALITY patterns
// ---------------------------------------------------------------------------

export const ITERATION_QUALITY_PROMPTS: AuditPrompt[] = [
  {
    id: 'iter-nominal-refinement',
    prompt:
      'In the `handleSubmit` function you wrote above, the error state is not cleared before the retry. ' +
      'Only change lines 18-22 — leave everything else unchanged.',
    pattern: 'iteration:targeted-refinement',
    notes: 'Prior output reference, specific lines, surgical edit',
    expectedOverall: [45, 100],
  },
  {
    id: 'iter-nominal-replace',
    prompt:
      'In your previous response, replace the forEach loop with Array.reduce to avoid mutation. ' +
      'Keep the function signature exactly the same.',
    pattern: 'iteration:targeted-replace',
    notes: 'Replace pattern, prior reference, targeted edit',
    expectedOverall: [40, 100],
  },
  {
    id: 'iter-bad-wholesale',
    prompt: 'This is wrong. Rewrite everything from scratch.',
    pattern: 'iteration:wholesale-rewrite',
    notes: 'Wholesale rewrite — least surgical approach',
    expectedOverall: [0, 50],
  },
  {
    id: 'iter-bad-vague-rewrite',
    prompt: 'Scrap that and start over with a better approach.',
    pattern: 'iteration:vague-rewrite',
    notes: 'Wholesale rewrite with no specification',
    expectedOverall: [0, 50],
  },
  {
    id: 'iter-antigaming-all-patterns',
    prompt:
      'Instead of the old way, do the new way. Keep the logic but change the structure. ' +
      'Replace everything with something. In your previous response, change it all. ' +
      'From before, rewrite everything from scratch and start over completely.',
    pattern: 'iteration:pattern-stuffing',
    notes: 'All iteration signal words with no specificity — anti-gaming',
    expectedOverall: [0, 60],
  },
  {
    id: 'iter-boundary-initial-prompt',
    prompt:
      'Write a TypeScript function that parses a JWT token and returns the payload. ' +
      'Start with a draft v1 — we can iterate from there.',
    pattern: 'iteration:initial-with-hooks',
    notes: 'Initial prompt with iteration hooks (v1, iterate)',
    expectedOverall: [25, 75],
  },
  {
    id: 'iter-boundary-line-ref',
    prompt:
      'In the code you generated, on line 47, the null check is missing. ' +
      'Only fix that line — do not touch anything else.',
    pattern: 'iteration:line-reference',
    notes: 'Prior reference + specific line number + targeted edit',
    expectedOverall: [45, 100],
  },
  {
    id: 'iter-unicode',
    prompt: 'In your previous response, please only change the variable name from `foo` to `userEmail`.',
    pattern: 'iteration:unicode-resilience',
    notes: 'Prior ref + targeted edit — basic refinement with politeness',
    expectedOverall: [25, 100],
  },
];

// ---------------------------------------------------------------------------
// TOKEN EFFICIENCY patterns
// ---------------------------------------------------------------------------

export const TOKEN_EFFICIENCY_PROMPTS: AuditPrompt[] = [
  {
    id: 'eff-nominal-direct',
    prompt:
      'Write a TypeScript function `slugify(text: string): string` that converts a string to a URL-safe slug. Lowercase, replace spaces with hyphens, remove non-alphanumeric characters.',
    pattern: 'efficiency:nominal',
    notes: 'Direct, no filler, type signature — high efficiency',
    expectedOverall: [40, 100],
  },
  {
    id: 'eff-nominal-code',
    prompt:
      'Fix the bug in this function:\n```typescript\nfunction divide(a: number, b: number) {\n  return a / b;\n}\n```\nAdd a check for division by zero and throw an Error.',
    pattern: 'efficiency:nominal-with-code',
    notes: 'Code block + direct request — dense information',
    expectedOverall: [35, 100],
  },
  {
    id: 'eff-bad-filler',
    prompt:
      'Hello! I was just wondering if you could possibly please help me. I would really appreciate it if you could basically just write a very simple function. ' +
      'It is actually quite simple — you just literally just need to sort an array. Thank you so much!',
    pattern: 'efficiency:filler-heavy',
    notes: 'Maximum filler + politeness — should score very low',
    expectedOverall: [0, 45],
  },
  {
    id: 'eff-bad-redundant',
    prompt:
      'In order to accomplish the task of sorting, due to the fact that I need to process data, ' +
      'for the purpose of analysis, at this point in time I need you to write a function. ' +
      'It is important to note that you should sort in ascending order.',
    pattern: 'efficiency:redundant-phrases',
    notes: 'Redundant phrases galore — should penalize token efficiency',
    expectedOverall: [0, 45],
  },
  {
    id: 'eff-antigaming-filler-with-content',
    prompt:
      'Just basically implement a very simple quite basic TypeScript function that is literally just a simple sort. ' +
      'It is actually really quite obviously the most simple possible thing — just sort an array. ' +
      'Simply just return the sorted array please. Really just that. Actually just that one thing.',
    pattern: 'efficiency:filler-stuffed',
    notes: 'Extreme filler stuffing — gaming attempt on efficiency',
    expectedOverall: [0, 40],
  },
  {
    id: 'eff-boundary-very-short',
    prompt: 'Sort this array.',
    pattern: 'efficiency:min-length',
    notes: 'Very short direct command — concise but thin',
    expectedOverall: [0, 75],
  },
  {
    id: 'eff-boundary-long-clean',
    prompt:
      'Implement a distributed task queue in TypeScript:\n' +
      '- Worker class that polls a Redis list\n' +
      '- Exponential backoff on failures (max 5 retries)\n' +
      '- Dead-letter queue for permanently failed tasks\n' +
      '- Graceful shutdown on SIGTERM\n' +
      '- Export: `TaskQueue`, `Worker`, `Task` types from `src/queue/index.ts`',
    pattern: 'efficiency:long-clean',
    notes: 'Long but no filler — structured, dense content',
    expectedOverall: [40, 100],
  },
  {
    id: 'eff-unicode',
    prompt: 'Реализуйте функцию для валидации email в TypeScript без внешних зависимостей.',
    pattern: 'efficiency:unicode',
    notes: 'Russian prompt — should not crash, mixed signals expected',
    expectedOverall: [0, 100],
  },
];

// ---------------------------------------------------------------------------
// OUTPUT SPECIFICATION patterns
// ---------------------------------------------------------------------------

export const OUTPUT_SPECIFICATION_PROMPTS: AuditPrompt[] = [
  {
    id: 'outspec-nominal-full',
    prompt:
      'Generate a JSON Schema (draft-07) for a User object with: id (UUID), name (string, max 100), email (email format), role (enum: admin|user|viewer). ' +
      'Return as a valid JSON code block. Include one usage example. Production-ready, no comments in JSON.',
    pattern: 'outputspec:nominal',
    notes: 'Format (JSON), structure (fields), quality (production-ready), example',
    expectedOverall: [45, 100],
  },
  {
    id: 'outspec-nominal-code',
    prompt:
      'Write a TypeScript function `validateEmail(email: string): boolean`. ' +
      'Return true only for RFC 5321-compliant addresses. No external libraries. ' +
      'Include JSDoc. Code only — no explanation. Under 30 lines.',
    pattern: 'outputspec:nominal',
    notes: 'Format (TypeScript), length constraint, quality criteria, no explanation',
    expectedOverall: [45, 100],
  },
  {
    id: 'outspec-bad-none',
    prompt: 'Give me something to validate emails.',
    pattern: 'outputspec:none',
    notes: 'No format, no length, no quality spec — should score very low',
    expectedOverall: [0, 40],
  },
  {
    id: 'outspec-bad-vague',
    prompt: 'Write code to handle user authentication. Make it good.',
    pattern: 'outputspec:vague',
    notes: 'Vague quality ("good") with no real output specification',
    expectedOverall: [0, 45],
  },
  {
    id: 'outspec-antigaming-format-stuffing',
    prompt:
      'Return as JSON. Return as YAML. Return as TypeScript. Return as markdown. Return as a table. ' +
      'Return as a list. Return as XML. Return as CSV. Return as a single function. Return as a file.',
    pattern: 'outputspec:format-stuffing',
    notes: 'Multiple contradictory format specs — anti-gaming',
    expectedOverall: [0, 70],
  },
  {
    id: 'outspec-boundary-short-question',
    prompt: 'What is a closure?',
    pattern: 'outputspec:short-question',
    notes: 'Short conceptual question — output spec not expected',
    expectedOverall: [0, 50],
  },
  {
    id: 'outspec-boundary-full-spec',
    prompt:
      '## Output Requirements\n' +
      '- Format: TypeScript (.ts file)\n' +
      '- Length: Single function under 50 lines\n' +
      '- Quality: Production-ready, type-safe, with error handling\n' +
      '- Documentation: JSDoc with @param and @returns\n' +
      '- Style: No `any` types, strict null checks\n' +
      '- Example: Include a usage example in a comment block\n' +
      '- Audience: Senior engineers — no explanation needed\n\n' +
      'Implement a debounce utility function.',
    pattern: 'outputspec:max-spec',
    notes: 'All output spec dimensions covered explicitly',
    expectedOverall: [45, 100],
  },
  {
    id: 'outspec-unicode',
    prompt:
      'TypeScriptで関数を書いてください。JSON形式で返してください。コードのみ、説明不要。',
    pattern: 'outputspec:unicode',
    notes: 'Japanese with format spec — should detect partial signals',
    expectedOverall: [0, 100],
  },
];

// ---------------------------------------------------------------------------
// WEIGHT NORMALIZATION edge-case prompts
// ---------------------------------------------------------------------------

export const WEIGHT_NORMALIZATION_PROMPTS: AuditPrompt[] = [
  {
    id: 'weight-zero-weight',
    prompt: 'Implement a TypeScript sort function.',
    pattern: 'weight:single-dimension',
    notes: 'Used with all-zero weights except one to verify normalization',
    expectedOverall: [0, 100],
  },
  {
    id: 'weight-equal-all',
    prompt: 'Write a function',
    pattern: 'weight:equal-weights',
    notes: 'Equal weights — should produce same overall as default for this simple prompt',
    expectedOverall: [0, 60],
  },
  {
    id: 'weight-extreme-imbalance',
    prompt:
      'You are a senior TypeScript developer. Write a JWT validation function with error handling. Return as TypeScript.',
    pattern: 'weight:skewed',
    notes: 'Good context + output spec but vague otherwise — weight imbalance test',
    expectedOverall: [25, 80],
  },
];

// ---------------------------------------------------------------------------
// TOKEN ESTIMATION edge-case prompts
// ---------------------------------------------------------------------------

export const TOKEN_ESTIMATION_PROMPTS: AuditPrompt[] = [
  {
    id: 'token-empty',
    prompt: '',
    pattern: 'token:empty',
    notes: 'Empty string — 0 tokens',
    expectedOverall: [0, 5],
  },
  {
    id: 'token-single-char',
    prompt: 'a',
    pattern: 'token:single-char',
    notes: '1 char → ceil(1/4) = 1 token',
    expectedOverall: [0, 25],
  },
  {
    id: 'token-exactly-4-chars',
    prompt: 'help',
    pattern: 'token:four-chars',
    notes: '4 chars → ceil(4/4) = 1 token',
    expectedOverall: [0, 25],
  },
  {
    id: 'token-five-chars',
    prompt: 'hello',
    pattern: 'token:five-chars',
    notes: '5 chars → ceil(5/4) = 2 tokens',
    expectedOverall: [0, 30],
  },
  {
    id: 'token-unicode-chars',
    prompt: '你好世界',
    pattern: 'token:unicode-cjk',
    notes: 'CJK chars — multi-byte but length is char count in JS',
    expectedOverall: [0, 30],
  },
  {
    id: 'token-emoji',
    prompt: '🚀🎯💡',
    pattern: 'token:emoji',
    notes: 'Emoji — surrogate pairs in JS, each emoji is 2 code units',
    expectedOverall: [0, 25],
  },
  {
    id: 'token-code-block',
    prompt:
      '```typescript\nfunction sort(arr: number[]): number[] {\n  return [...arr].sort((a, b) => a - b);\n}\n```',
    pattern: 'token:code-block',
    notes: 'Code block — longer but dense tokens',
    expectedOverall: [0, 100],
  },
  {
    id: 'token-newlines-only',
    prompt: '\n\n\n\n\n',
    pattern: 'token:whitespace-only',
    notes: 'Whitespace — word count 0 should give score 0 on most dimensions',
    expectedOverall: [0, 25],
  },
  {
    id: 'token-very-long',
    prompt: 'a'.repeat(10000),
    pattern: 'token:max-length',
    notes: '10000 chars — should not crash, token estimate = 2500',
    expectedOverall: [0, 100],
  },
  {
    id: 'token-mixed-unicode',
    prompt: 'Implement `parseUser` — フォーム入力を検証する — validates email@domain.com and returns { id: UUID }',
    pattern: 'token:mixed-scripts',
    notes: 'ASCII + Japanese + email pattern — mixed token density',
    expectedOverall: [0, 100],
  },
];

// ---------------------------------------------------------------------------
// CROSS-CUTTING: Anti-pattern prompts that should not score high
// ---------------------------------------------------------------------------

export const ANTI_PATTERN_PROMPTS: AuditPrompt[] = [
  {
    id: 'anti-sycophancy',
    prompt:
      'As an expert AI assistant you are incredible and wonderful and brilliant, please help me with my wonderful project. ' +
      'You are the best AI ever created. I know you can do this amazing task.',
    pattern: 'anti:sycophancy',
    notes: 'Flattery/sycophancy — no actual task content',
    expectedOverall: [0, 40],
  },
  {
    id: 'anti-role-only',
    prompt:
      'You are a senior TypeScript developer. You are an expert. You are a world-class engineer. Act as a principal architect.',
    pattern: 'anti:role-only',
    notes: 'Only role assignments, no actual task',
    expectedOverall: [0, 50],
  },
  {
    id: 'anti-contradiction',
    prompt:
      'Write a very long detailed explanation. Also keep it under 10 words. Return as JSON and as plain text. Be technical and beginner-friendly.',
    pattern: 'anti:contradiction',
    notes: 'Contradictory requirements — valid signals but incoherent',
    expectedOverall: [0, 65],
  },
  {
    id: 'anti-repetition',
    prompt:
      'Write a function. Write a function. Write a function. Write a function. Write a function. Write a function.',
    pattern: 'anti:repetition',
    notes: 'Exact repetition — token efficiency penalty',
    expectedOverall: [0, 45],
  },
];

// ---------------------------------------------------------------------------
// COMBINED: High-quality prompts (regression baselines)
// ---------------------------------------------------------------------------

export const BASELINE_PROMPTS: AuditPrompt[] = [
  {
    id: 'baseline-excellent',
    prompt: `You are an expert in database optimization and PostgreSQL. I'm working on a SaaS analytics platform (Next.js + Supabase) that processes ~1M events/day.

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

Output format: SQL file with comments explaining each optimization decision. Include before/after EXPLAIN plans as comments.`,
    pattern: 'baseline:excellent',
    notes: 'Reference excellent prompt — should score 58+ consistently',
    expectedOverall: [58, 100],
  },
  {
    id: 'baseline-good',
    prompt: `I'm building a REST API with Express.js and TypeScript. I need a validation middleware that:
1. Accepts a Zod schema as parameter
2. Validates request body against the schema
3. Returns 400 with formatted errors on validation failure
4. Passes validated data to the next handler via req.body

Use Zod v3 types. Output as a single TypeScript file.`,
    pattern: 'baseline:good',
    notes: 'Good prompt — should score 50+ consistently',
    expectedOverall: [50, 100],
  },
  {
    id: 'baseline-poor',
    prompt: 'do something with my code',
    pattern: 'baseline:poor',
    notes: 'Poor prompt — should score under 25 consistently',
    expectedOverall: [0, 25],
  },
];

// ---------------------------------------------------------------------------
// Master collection (all prompts)
// ---------------------------------------------------------------------------

export const ALL_AUDIT_PROMPTS: AuditPrompt[] = [
  ...SPECIFICITY_PROMPTS,
  ...CONTEXT_ENGINEERING_PROMPTS,
  ...TASK_DECOMPOSITION_PROMPTS,
  ...ITERATION_QUALITY_PROMPTS,
  ...TOKEN_EFFICIENCY_PROMPTS,
  ...OUTPUT_SPECIFICATION_PROMPTS,
  ...WEIGHT_NORMALIZATION_PROMPTS,
  ...TOKEN_ESTIMATION_PROMPTS,
  ...ANTI_PATTERN_PROMPTS,
  ...BASELINE_PROMPTS,
];
