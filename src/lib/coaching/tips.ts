import { PromptScore, DimensionKey } from '../scoring/types';
import { CoachingTip, ScoreTier, TierDefinition, DimensionTips } from './types';

// ---------------------------------------------------------------------------
// Tier definitions
// ---------------------------------------------------------------------------

const TIERS: TierDefinition[] = [
  { tier: 'beginner', min: 0, max: 30, nextTierMin: 31 },
  { tier: 'developing', min: 31, max: 50, nextTierMin: 51 },
  { tier: 'intermediate', min: 51, max: 70, nextTierMin: 71 },
  { tier: 'advanced', min: 71, max: 85, nextTierMin: 86 },
  { tier: 'expert', min: 86, max: 100, nextTierMin: null },
];

function getTier(score: number): TierDefinition {
  for (const tier of TIERS) {
    if (score >= tier.min && score <= tier.max) return tier;
  }
  return TIERS[TIERS.length - 1];
}

// ---------------------------------------------------------------------------
// AES weights (must match engine.ts defaults for potentialGain calculation)
// ---------------------------------------------------------------------------

const AES_WEIGHTS: Record<DimensionKey, number> = {
  specificity: 0.20,
  contextEngineering: 0.20,
  taskDecomposition: 0.15,
  iterationQuality: 0.10,
  tokenEfficiency: 0.15,
  outputSpecification: 0.20,
};

// ---------------------------------------------------------------------------
// Dimension tip databases
// ---------------------------------------------------------------------------

const DIMENSION_TIP_DB: DimensionTips[] = [
  // ===========================================================================
  // SPECIFICITY
  // ===========================================================================
  {
    dimension: 'specificity',
    displayName: 'Specificity',
    tiers: {
      beginner: [
        'Your prompt is too vague for the AI to produce a useful response. Start by naming exactly what you want built, fixed, or explained.',
        'Replace vague words like "good", "better", "nice" with measurable criteria. Instead of "make it better", try "reduce response time to under 200ms".',
        'Name the specific technology, language, or framework you\'re working with. "Fix my code" tells the AI nothing; "Fix the TypeScript compile error in my React component" gives it a target.',
        'Include at least one concrete number in your prompt: a count, a size limit, a deadline, a version number. Specifics anchor the AI\'s response to reality.',
      ],
      developing: [
        'You\'re naming the general area but not the exact target. Instead of "write a function to process data", say "write a TypeScript function that parses a CSV string into an array of User objects with name, email, and role fields".',
        'Reference specific files, endpoints, or components by name. "Update the auth flow" is vague; "Update the login handler in src/auth/login.ts to validate email format before calling the Supabase signIn method" is actionable.',
        'Use precise action verbs: "implement", "refactor", "validate", "parse", "serialize" instead of "do", "make", "handle", "deal with".',
        'State the scope boundary. Tell the AI exactly which files, functions, or layers are in play and which are off-limits. "Only modify the API route handler, not the database schema."',
      ],
      intermediate: [
        'You\'re specific about what, but layer in the why. "Add input validation to the signup form" is good; "Add input validation to the signup form because users are submitting empty strings that crash the email service" is better -- it helps the AI make edge-case decisions.',
        'Quantify acceptance criteria. "The response should be fast" is unmeasurable. "The endpoint must respond in under 100ms for 95th percentile requests with a payload under 1KB" is testable.',
        'Name the exact data shapes involved. Instead of "the user object", provide the interface: `{ id: string, email: string, plan: \'free\' | \'pro\' }`. This eliminates guessing.',
        'When asking for multiple outputs, number them and assign separate specs to each. "Generate (1) a Zod schema matching the interface, (2) a validation middleware using that schema, (3) unit tests covering empty, valid, and malformed inputs."',
      ],
      advanced: [
        'Specify not just what the code should do, but how it should integrate. "This function will be called from a Next.js Server Action, so it must not use browser APIs and should throw errors that the error boundary can catch."',
        'Define negative space: what the solution should NOT do. "Do not add any new dependencies", "Do not modify the public API surface", "Avoid recursion due to stack depth concerns on this dataset size."',
        'Include version-specific constraints when they matter. "Use the Node.js 20 built-in test runner, not Jest" or "Target ES2022 -- no need for polyfills for optional chaining."',
        'Reference the exact error message, stack trace, or test failure output you\'re seeing. Copying the raw error gives the AI diagnostic data instead of forcing it to guess the symptom.',
      ],
      expert: [
        'You\'re already precise. Push further by specifying performance envelopes: "Must handle 10K concurrent WebSocket connections on a 2-vCPU container with < 500MB memory."',
        'Specify the review criteria you\'ll use to evaluate the output. "I will review this for: (1) correct handling of null and undefined, (2) no N+1 queries, (3) proper cleanup of event listeners on unmount."',
        'For complex prompts, include a decision matrix for ambiguous cases. "If the API returns a 429, retry with exponential backoff up to 3 times. If it returns a 503, fail immediately and surface the error."',
        'Pre-specify the test cases the solution must pass. "Given input [1, 2, 3], output 6. Given input [], throw EmptyArrayError. Given input [-1, 0, 1], output 0." This acts as a contract.',
      ],
    },
  },

  // ===========================================================================
  // CONTEXT ENGINEERING
  // ===========================================================================
  {
    dimension: 'contextEngineering',
    displayName: 'Context Engineering',
    tiers: {
      beginner: [
        'The AI has zero knowledge of your project. Start every prompt with a 1-2 sentence summary: "I\'m building a Next.js SaaS dashboard with Supabase auth and Stripe billing."',
        'Tell the AI what role to play. "You are a senior backend engineer reviewing my API design" produces fundamentally different output than asking the same question with no role framing.',
        'Include your tech stack upfront. The AI will generate Python solutions for a TypeScript project, or use deprecated APIs, if you don\'t anchor it to your specific environment.',
        'State what you\'ve already tried and why it didn\'t work. "I tried using useEffect but it causes an infinite re-render loop because the dependency array includes the fetched data object" saves the AI from suggesting what already failed.',
      ],
      developing: [
        'Include relevant constraints before asking for a solution. "We use Postgres 15, deploy on Vercel serverless, and can\'t use long-running connections" prevents answers that won\'t work in your environment.',
        'Paste the relevant code snippet or interface the AI needs to work with. Don\'t make it reconstruct your codebase from description alone -- show it the actual types, function signatures, or config.',
        'State your experience level and goal orientation. "I\'m learning GraphQL and want to understand the resolver pattern, not just get working code" shapes the response depth and teaching style.',
        'Name the audience for the output. "This will be reviewed by a junior developer" or "This is for a technical blog post aimed at senior engineers" changes tone, depth, and assumption level.',
        'Provide an example of the input data the code will process. A sample JSON payload, a database row, or a user action sequence grounds the AI in real data shapes.',
      ],
      intermediate: [
        'Layer context strategically: project background first, then specific file context, then the ask. This mirrors how a human colleague would need to be briefed.',
        'Include negative constraints alongside positive ones. "Use fetch, not axios" and "Must work without a build step" prevent the AI from reaching for its defaults.',
        'When asking about architecture, provide the current architecture diagram or file tree. "Here\'s our current structure: src/api/, src/services/, src/models/. Where should a new notification service live?"',
        'Share the relevant portion of your package.json, tsconfig, or framework config when the question involves build, bundling, or compatibility concerns.',
        'Reference the coding conventions in your project. "We use barrel exports, kebab-case filenames, and Zod for all runtime validation." This prevents style mismatches.',
      ],
      advanced: [
        'For debugging prompts, provide the full error context: error message, stack trace, the code that triggers it, what changed recently, and what the expected behavior was. This is the difference between a 3-turn debug session and a 1-turn fix.',
        'Include business logic context that affects technical decisions. "This is a HIPAA-compliant system, so we cannot log PII or store it in client-side state" fundamentally changes the architecture.',
        'When context is large, summarize and link. "The full migration is 200 lines (I can paste if needed), but the key constraint is: we\'re adding a non-nullable column to a table with 5M rows and zero downtime."',
        'Specify the operational environment. "This runs as an AWS Lambda with a 15-second timeout, 256MB memory, and connects to an RDS instance via VPC" constrains the solution space productively.',
      ],
      expert: [
        'You\'re providing solid context. Consider pre-empting the AI\'s likely questions. "Before you ask: yes, we\'ve considered caching and rejected it because the data changes per-request. The bottleneck is the join across 3 tables."',
        'For multi-step problems, provide a map of what you\'ve decided vs. what\'s still open. "Architecture is settled: event-driven with SQS. I need help with: (1) dead letter queue strategy, (2) idempotency key design."',
        'Include the tradeoffs you\'ve already evaluated. "I\'m choosing between Prisma and Drizzle. Prisma\'s migration tooling is better but Drizzle\'s query performance is 3x faster in our benchmarks. Help me decide based on our 50-table schema."',
        'Share relevant metrics that constrain the solution. "Current p99 latency is 850ms. Target is 200ms. Profile shows 60% of time in the ORM layer." This focuses the AI on the actual bottleneck.',
      ],
    },
  },

  // ===========================================================================
  // TASK DECOMPOSITION
  // ===========================================================================
  {
    dimension: 'taskDecomposition',
    displayName: 'Task Decomposition',
    tiers: {
      beginner: [
        'Your prompt packs multiple tasks into one sentence. Split them up. Instead of "build a login page with auth and redirect and error handling", list each as a separate numbered step.',
        'Use numbered lists for sequential tasks: "1. Create the database table. 2. Write the API endpoint. 3. Build the React form. 4. Wire form submission to the API." The AI handles each step better when they\'re explicit.',
        'If your prompt uses "and" more than twice, it probably contains multiple tasks that should be separated. Each "and" is a candidate for a new bullet point.',
        'Start with the simplest possible version of your request. "Create a function that adds two numbers and returns the result" first, then iterate to add error handling, type checks, and edge cases.',
      ],
      developing: [
        'Break your request into phases: setup, implementation, validation. "Phase 1: Define the TypeScript interfaces. Phase 2: Implement the service layer. Phase 3: Write tests for each public method."',
        'Use bullet points to separate distinct requirements from sequential steps. Numbered lists for order-dependent work, bullets for independent criteria.',
        'Separate the "what to build" from the "how to build it". First describe the desired behavior, then specify implementation constraints. This prevents the AI from conflating requirements with instructions.',
        'When your prompt exceeds 3 sentences, add structure. Use markdown headers (## Context, ## Requirements, ## Output Format) to organize sections visually.',
        'Identify dependencies between tasks explicitly. "Step 2 depends on the interface defined in Step 1. Step 3 can be done independently." This helps the AI plan its approach.',
      ],
      intermediate: [
        'Use a requirements checklist that the AI can reference back to. "The solution must: [ ] handle empty arrays, [ ] throw on negative inputs, [ ] return a new array (not mutate), [ ] work with readonly arrays." This becomes a built-in review guide.',
        'For complex features, decompose into layers: data model, business logic, API surface, UI. Ask the AI to handle one layer at a time, or explicitly mark which layers you want in a single response.',
        'Assign explicit priority or ordering to your sub-tasks. "Critical: auth must work. Important: add rate limiting. Nice-to-have: add request logging." This tells the AI where to invest its reasoning effort.',
        'Separate functional requirements from non-functional requirements. "Functional: endpoint accepts POST with a JSON body containing email and password. Non-functional: must respond in under 50ms, log all failures to stderr."',
      ],
      advanced: [
        'For multi-file changes, specify the exact file-by-file plan. "In types.ts: add the NotificationPreference interface. In service.ts: add getPreferences() and updatePreferences(). In route.ts: add GET and PATCH handlers." This prevents the AI from inventing its own file structure.',
        'Use a decision tree for conditional logic. "If the user has a free plan, return a 403. If they have a pro plan but exceeded their quota, return a 429 with a Retry-After header. If they have capacity, proceed."',
        'Decompose test scenarios separately from implementation. "Implementation: write the debounce function. Tests: (1) calls handler after delay, (2) resets timer on rapid calls, (3) handles cancellation, (4) preserves `this` context."',
        'When asking for a refactor, list each transformation as an atomic step. "1. Extract the validation logic into a pure function. 2. Replace the callback with async/await. 3. Add return type annotations. 4. Remove unused imports." Atomic steps are reviewable.',
      ],
      expert: [
        'You structure well. Push further by specifying the review order: "Implement in this order, but I\'ll review in reverse: I\'ll check tests first, then the implementation, then the types. Make sure each layer stands on its own."',
        'For large features, define a contract between components before asking for implementations. "The API contract is: POST /api/notify accepts { userId: string, channel: \'email\' | \'sms\', message: string } and returns { id: string, status: \'queued\' }. Now implement the handler."',
        'Use explicit checkpoints in multi-step prompts. "After Step 2, pause and show me the type definitions before proceeding to the implementation. I want to validate the data model first."',
        'Decompose uncertainty separately from known requirements. "Known: we need a caching layer. Unknown: whether to use Redis or an in-memory LRU cache. Please present both options with the same interface so we can swap later."',
      ],
    },
  },

  // ===========================================================================
  // ITERATION QUALITY
  // ===========================================================================
  {
    dimension: 'iterationQuality',
    displayName: 'Iteration Quality',
    tiers: {
      beginner: [
        'When refining an AI response, don\'t repeat your entire original prompt. Reference the previous output directly: "In the function you just wrote, the error handling on line 15 swallows the exception silently. Rethrow it with the original message."',
        'Instead of saying "that\'s not what I wanted", explain exactly what\'s wrong and what you expected instead. "The function returns a string, but I need it to return a parsed Date object" is actionable.',
        'Avoid "start over" unless the approach is fundamentally wrong. Targeted edits are faster and produce better results: "Keep the overall structure but replace the forEach with a reduce to accumulate the total."',
        'Copy the specific line or block that needs changing and mark what\'s wrong with it. "This line: `if (user.role = \'admin\')` uses assignment instead of comparison. Change to `===`."',
      ],
      developing: [
        'Use the "keep X, change Y" pattern: "Keep the API route structure but change the response format from a flat object to a nested object grouped by category."',
        'When the AI gets the approach right but details wrong, call out the specific detail: "The regex is correct but the capture group should be non-greedy. Change `(.*)` to `(.*?)`."',
        'Reference specific functions, variables, or blocks by name. "In the `validateEmail` function, add a check for disposable email domains before the format check" is far better than "add more validation".',
        'State what\'s working before asking for changes. "The component renders correctly and handles loading state well. Two things to fix: (1) the error state shows a raw error object instead of a message, (2) the retry button doesn\'t clear the error before refetching."',
      ],
      intermediate: [
        'Reference the previous output by line number or function name for surgical edits. "On line 23, the catch block logs the error but doesn\'t return an error response. Add `return res.status(500).json({ error: \'Internal server error\' })`."',
        'Use "leave everything else unchanged" as an explicit instruction. Without it, the AI may reformat, rename, or reorganize code you didn\'t ask it to touch.',
        'When iterating on a long response, quote the specific section you want changed. Use backticks or a code block to isolate the exact fragment: "Change this: `fetchData().then(...)` to this: `const data = await fetchData()`".',
        'Chain refinements in priority order. "First priority: fix the null pointer on line 8. Second: add the missing return type. Third: rename `data` to `userProfiles` for clarity." This ensures the critical fix doesn\'t get lost.',
      ],
      advanced: [
        'When the AI produces a solution with an architectural flaw, diagnose the root cause rather than patching symptoms. "The issue isn\'t the missing null check -- it\'s that the function assumes the API always returns a body. Restructure to handle 204 No Content responses at the top."',
        'Use diff-style instructions for precision: "Replace lines 12-18 (the entire try block) with a call to the new `safeExecute` wrapper, passing the same arguments."',
        'When iterating on test cases, reference the specific assertion that fails: "The second test case passes now but the third one (`should handle concurrent requests`) still fails because the mock isn\'t reset between calls. Add `jest.clearAllMocks()` in beforeEach."',
        'Specify the scope of changes explicitly: "Only modify the `handleSubmit` function. Do not change the JSX, the state declarations, or the useEffect. I want to see the minimal diff."',
      ],
      expert: [
        'You iterate well. For maximum efficiency, batch related changes into a single turn with explicit grouping: "Three changes to the auth middleware: (1) Extract the token from the Authorization header instead of cookies, (2) Add a 5-minute clock skew tolerance to JWT validation, (3) Cache validated tokens for 30 seconds using a WeakMap."',
        'When an approach needs rethinking, provide the new mental model rather than just rejecting the old one. "The current approach treats permissions as a flat list. Restructure to use a hierarchical model where `admin` inherits all `editor` permissions, and `editor` inherits all `viewer` permissions."',
        'Use regression constraints in iterations: "This change must not break the existing tests. Run through the test scenarios mentally: (1) valid token, (2) expired token, (3) malformed token, (4) missing token. Ensure all four still produce correct behavior."',
        'For performance-critical iterations, specify the measurement criteria: "The current implementation does 3 sequential DB queries. Refactor to use Promise.all for the independent queries (1 and 2) and keep query 3 sequential since it depends on their results. Expected improvement: ~2x latency reduction."',
      ],
    },
  },

  // ===========================================================================
  // TOKEN EFFICIENCY
  // ===========================================================================
  {
    dimension: 'tokenEfficiency',
    displayName: 'Token Efficiency',
    tiers: {
      beginner: [
        'You\'re spending tokens on preamble that adds no information. Skip "Hi, I was wondering if you could help me with something" and start with the request directly: "Write a function that..."',
        'Remove filler words that add length without meaning: "just", "really", "basically", "actually", "simply", "quite". They\'re conversational padding the AI doesn\'t need.',
        'Don\'t say "please", "thank you", or "would you kindly". The AI doesn\'t have feelings and these tokens cost money without improving output quality.',
        'Stop repeating your question in different words hoping the AI "understands better". State it once clearly. If unclear, add specifics -- don\'t add synonyms.',
      ],
      developing: [
        'Replace wordy phrases with concise equivalents. "In order to" becomes "to". "Due to the fact that" becomes "because". "At this point in time" becomes "now". Each swap saves 3-6 tokens.',
        'Don\'t narrate your thought process: "So I was thinking about this problem and I realized that maybe what we need is..." Just state what you need. "Implement a retry mechanism with exponential backoff."',
        'Use shorthand for common instructions: "TS" for TypeScript, "fn" for function, "impl" for implement, "w/" for "with". The AI understands these abbreviations perfectly.',
        'Remove meta-commentary: "I know this might be a silly question but..." or "I\'m not sure if this is the right approach but..." Just ask. The AI will give its best answer regardless.',
        'Don\'t repeat the same constraint in multiple places. State it once, clearly, in one location. If you find yourself writing "remember to..." later in the prompt, your structure needs work.',
      ],
      intermediate: [
        'Use code blocks instead of prose to describe data shapes. `{ id: string, name: string, items: Item[] }` is 10x more token-efficient and precise than "an object with a string ID, a string name, and an array of items where each item has..."',
        'For reference material, include only the relevant portions. Don\'t paste an entire 200-line file when the AI only needs to see the 15-line function you\'re asking about.',
        'Combine related instructions into structured lists rather than separate sentences. A 5-item numbered list is more token-efficient than 5 separate paragraphs saying the same things.',
        'Use table format for structured constraints instead of prose. A 3-column table (Field | Type | Constraint) conveys more information in fewer tokens than describing each field in a sentence.',
      ],
      advanced: [
        'Audit your prompt for information density. Every sentence should either provide context the AI needs or specify a requirement. If a sentence does neither, cut it.',
        'Use references instead of repetition. "Apply the same pattern from the UserService to OrderService" is more efficient than re-describing the pattern. The AI can look up from context.',
        'For multi-turn conversations, don\'t re-establish context the AI already has. It remembers the conversation. Just provide the delta: new requirements, corrections, or additional constraints.',
        'Leverage the AI\'s training data. You don\'t need to explain what a "singleton pattern" or "repository pattern" is. Just say "use the repository pattern" and specify only the parts that deviate from the standard.',
      ],
      expert: [
        'You write efficiently. Watch for diminishing returns: some prompts are too terse, causing the AI to guess and produce wrong output that costs more tokens to fix in follow-ups.',
        'For recurring prompt patterns, create templates with placeholders. "Implement [COMPONENT] following the same patterns as [REFERENCE_COMPONENT], with these differences: [DIFF_LIST]." Consistent structure, minimal per-use tokens.',
        'Measure your prompt-to-output ratio. If you\'re writing 500 tokens to get 50 tokens of useful output, the prompt is likely over-specified. If you\'re writing 20 tokens and getting 2000 tokens of meandering output, you\'re under-specified.',
        'Consider prompt compression techniques: use JSON-like syntax for structured requirements, pipe notation for alternatives (error|warning|info), and inline type annotations instead of prose descriptions.',
      ],
    },
  },

  // ===========================================================================
  // OUTPUT SPECIFICATION
  // ===========================================================================
  {
    dimension: 'outputSpecification',
    displayName: 'Output Specification',
    tiers: {
      beginner: [
        'Tell the AI what format you want the answer in. Without "Return as JSON" or "Write as a TypeScript function", the AI guesses -- and often guesses wrong.',
        'Specify the length you expect. "In 3 bullet points", "under 100 words", or "as a single function" prevents getting a 500-line essay when you wanted a 10-line snippet.',
        'Name the output artifact. Are you asking for a function, a class, a config file, a SQL query, a test suite, or an explanation? "Write a function" and "explain how to write a function" produce entirely different outputs.',
        'If you want code, say what language and file type. "Write this in TypeScript as a .ts file" prevents getting JavaScript, Python, or pseudocode.',
      ],
      developing: [
        'Specify the structure of the output, not just the format. "Return a JSON object with keys: `success` (boolean), `data` (array of User objects), and `error` (string | null)" is a complete output contract.',
        'State quality requirements: "production-ready with error handling", "with JSDoc comments on public methods", "with inline comments explaining the regex". Quality is a dimension the AI will skip unless asked.',
        'Include an example of what you want the output to look like. Even a rough sketch -- "something like: `{ users: [...], total: 42, page: 1 }`" -- dramatically reduces ambiguity.',
        'Specify what to include AND what to exclude. "Return only the function body, not the imports, tests, or usage examples" prevents bloated responses.',
        'Tell the AI whether you want an explanation alongside the code or just the code. "Code only, no commentary" or "Include a brief explanation of each step" sets clear expectations.',
      ],
      intermediate: [
        'Define the interface or type signature before asking for the implementation. "The function signature should be: `async function fetchUsers(filters: UserFilters): Promise<PaginatedResult<User>>`" pins down the contract.',
        'Specify error handling expectations. "Throw a custom ValidationError for invalid inputs, return null for not-found cases, and let network errors propagate" makes the error strategy explicit.',
        'For documentation output, specify the audience and depth. "Write API docs for these endpoints targeting frontend developers who are familiar with REST but new to our domain. Include request/response examples for each."',
        'When asking for multiple files, specify the file tree. "Create: (1) src/types/notification.ts -- interfaces, (2) src/services/notification.ts -- business logic, (3) src/api/notifications/route.ts -- API handler."',
      ],
      advanced: [
        'Specify the testing contract alongside the implementation. "The function should be testable without mocks by accepting a `fetcher` parameter that defaults to `globalThis.fetch`. Tests should cover: success, network error, and malformed response."',
        'Define the integration boundary. "This module exports only: `NotificationService` (class), `NotificationConfig` (type), and `createNotificationService` (factory). Everything else should be unexported implementation details."',
        'For complex outputs, define a validation checklist the AI should self-verify against before responding. "Before submitting: verify all TypeScript compiles, all edge cases from the spec are covered, and no `any` types are used."',
        'Specify the diff format when modifying existing code. "Show only the changed lines with 3 lines of context above and below, not the entire file" saves output tokens and makes review faster.',
      ],
      expert: [
        'Your output specs are strong. Consider adding performance benchmarks as acceptance criteria: "The serialization function should handle 10K objects in under 50ms on a modern machine. Include a benchmark script."',
        'For library/API design outputs, specify the consumer experience. "A developer using this library should be able to: (1) import and configure in under 5 lines, (2) see TypeScript errors for invalid configs at compile time, (3) get autocomplete for all public methods."',
        'Define the documentation-to-code ratio you want. "For every public function, include a JSDoc block with: description (1 sentence), @param for each parameter (type + purpose), @returns (what and when), @throws (which errors and when), @example (one usage example)."',
        'Specify the backward-compatibility contract. "The new version must: (1) accept all inputs the v1 API accepted, (2) return a superset of the v1 response shape, (3) emit deprecation warnings for v1-only fields via console.warn."',
      ],
    },
  },
];

// ---------------------------------------------------------------------------
// Priority assignment
// ---------------------------------------------------------------------------

function getPriority(score: number): 'high' | 'medium' | 'low' {
  if (score <= 40) return 'high';
  if (score <= 65) return 'medium';
  return 'low';
}

// ---------------------------------------------------------------------------
// Potential gain calculation
// ---------------------------------------------------------------------------

/**
 * Calculate the estimated AES improvement if this dimension reaches
 * the minimum score of the next tier.
 */
function calculatePotentialGain(
  dimensionKey: DimensionKey,
  currentScore: number,
): number {
  const tier = getTier(currentScore);
  if (tier.nextTierMin === null) return 0;

  const scoreDelta = tier.nextTierMin - currentScore;
  const weight = AES_WEIGHTS[dimensionKey];
  return Math.round(scoreDelta * weight);
}

// ---------------------------------------------------------------------------
// Tip selection
// ---------------------------------------------------------------------------

/**
 * Select the most relevant tips for a given dimension score.
 * Returns tips from the current tier, selecting up to `maxTips` tips.
 * For lower scores, also pulls one tip from the next tier up as a
 * "stretch goal".
 */
function selectTipsForDimension(
  dimensionDef: DimensionTips,
  score: number,
  maxTips = 3,
): string[] {
  const tier = getTier(score);
  const currentTierTips = dimensionDef.tiers[tier.tier];

  // Pick tips from the current tier
  const selected = currentTierTips.slice(0, maxTips);

  return selected;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate coaching tips for each dimension based on the user's current
 * PromptScore. Tips are sorted by priority (lowest-scoring dimensions first)
 * and include actionable advice specific to the user's current skill tier.
 *
 * @param score - The PromptScore produced by scorePrompt()
 * @returns An array of CoachingTip objects sorted by priority
 */
export function getCoachingTips(score: PromptScore): CoachingTip[] {
  const tips: CoachingTip[] = [];

  // Build tip objects for each dimension
  for (const dimensionDef of DIMENSION_TIP_DB) {
    const key = dimensionDef.dimension;
    const dimScore = score.dimensions[key];
    const currentScore = dimScore.score;
    const priority = getPriority(currentScore);
    const potentialGain = calculatePotentialGain(key, currentScore);
    const selectedTips = selectTipsForDimension(dimensionDef, currentScore);

    for (const tipText of selectedTips) {
      tips.push({
        dimension: dimensionDef.displayName,
        priority,
        currentScore,
        tip: tipText,
        potentialGain,
      });
    }
  }

  // Sort by priority: high first, then medium, then low
  // Within same priority, sort by lowest score first (most room for growth)
  const priorityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };

  tips.sort((a, b) => {
    const pDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
    if (pDiff !== 0) return pDiff;
    return a.currentScore - b.currentScore;
  });

  return tips;
}

/**
 * Get coaching tips for a single dimension only.
 * Useful for drill-down views in the UI.
 */
export function getDimensionCoachingTips(
  score: PromptScore,
  dimensionKey: DimensionKey,
): CoachingTip[] {
  const dimensionDef = DIMENSION_TIP_DB.find(d => d.dimension === dimensionKey);
  if (!dimensionDef) return [];

  const dimScore = score.dimensions[dimensionKey];
  const currentScore = dimScore.score;
  const priority = getPriority(currentScore);
  const potentialGain = calculatePotentialGain(dimensionKey, currentScore);
  const tier = getTier(currentScore);

  // For single-dimension view, return all tips from the current tier
  const allTierTips = dimensionDef.tiers[tier.tier];

  return allTierTips.map(tipText => ({
    dimension: dimensionDef.displayName,
    priority,
    currentScore,
    tip: tipText,
    potentialGain,
  }));
}

/**
 * Get a summary of the user's weakest dimensions with top-priority tips.
 * Returns at most `limit` tips, one per dimension, starting from the weakest.
 */
export function getTopCoachingTips(
  score: PromptScore,
  limit = 3,
): CoachingTip[] {
  const dimensionScores: { key: DimensionKey; score: number }[] = [];

  for (const key of Object.keys(score.dimensions) as DimensionKey[]) {
    dimensionScores.push({ key, score: score.dimensions[key].score });
  }

  // Sort by score ascending (weakest first)
  dimensionScores.sort((a, b) => a.score - b.score);

  const tips: CoachingTip[] = [];

  for (const { key } of dimensionScores.slice(0, limit)) {
    const dimensionDef = DIMENSION_TIP_DB.find(d => d.dimension === key);
    if (!dimensionDef) continue;

    const dimScore = score.dimensions[key];
    const currentScore = dimScore.score;
    const priority = getPriority(currentScore);
    const potentialGain = calculatePotentialGain(key, currentScore);
    const selectedTips = selectTipsForDimension(dimensionDef, currentScore, 1);

    if (selectedTips.length > 0) {
      tips.push({
        dimension: dimensionDef.displayName,
        priority,
        currentScore,
        tip: selectedTips[0],
        potentialGain,
      });
    }
  }

  return tips;
}
