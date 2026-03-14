import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { scorePrompt } from "@/lib/scoring/engine";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Seed templates — inserted when the table is empty
// ---------------------------------------------------------------------------

const SEED_TEMPLATES = [
  {
    title: "Detailed Code Review Request",
    description:
      "Request a thorough code review with specific focus areas, expected output format, and context about the codebase architecture.",
    template_text: `Review the following TypeScript function for: 1) correctness — verify edge cases for empty arrays and null inputs, 2) performance — identify any O(n²) patterns that could be optimized, 3) readability — suggest naming improvements and extract complex conditionals into helper functions. Return your review as a markdown table with columns: Line, Issue, Severity (critical/warning/suggestion), and Fix. After the table, provide a refactored version of the function with all critical and warning issues addressed. The function is part of a data pipeline that processes ~50k records per batch.`,
    category: "coding",
    dimension_focus: "outputSpecification",
    tags: ["code-review", "typescript", "refactoring"],
  },
  {
    title: "API Endpoint Design Specification",
    description:
      "Design a REST API endpoint with full context about the system, constraints, and expected behavior.",
    template_text: `Design a REST API endpoint for a user notification preferences system. Context: We use Express.js with TypeScript, PostgreSQL via Prisma ORM, and JWT auth middleware. The endpoint should handle GET (retrieve preferences) and PATCH (update preferences). Requirements: 1) Preferences include email_digest (daily/weekly/never), push_notifications (boolean), and quiet_hours (start_time, end_time as HH:MM). 2) PATCH should validate all fields and return 422 with field-level errors for invalid values. 3) Include rate limiting at 10 requests per minute per user. 4) Return the full preferences object after any update. Provide the complete route handler code, Prisma schema for the preferences table, request/response TypeScript types, and example curl commands for both endpoints.`,
    category: "coding",
    dimension_focus: "contextEngineering",
    tags: ["api-design", "rest", "typescript", "backend"],
  },
  {
    title: "Debug Investigation with Reproduction Steps",
    description:
      "Structured debugging prompt with full context, steps to reproduce, and expected vs actual behavior.",
    template_text: `I have a bug in a React application using React Query and Zustand. Environment: React 18.2, @tanstack/react-query 5.x, Zustand 4.x, running in Chrome 120. Steps to reproduce: 1) User navigates to /dashboard, triggering useQuery to fetch user data. 2) User clicks "Edit Profile" which opens a modal and updates Zustand store with form state. 3) User saves — mutation succeeds, invalidateQueries is called. 4) After refetch, the modal closes but the dashboard shows stale data until a hard refresh. Expected: Dashboard should show updated data after invalidateQueries resolves. Actual: Old data persists despite network tab confirming the refetch returned new data. I suspect a stale closure or incorrect cache key. Walk me through: 1) Most likely root causes ranked by probability, 2) Diagnostic steps I can take to isolate the issue, 3) The specific fix with code for each potential cause.`,
    category: "coding",
    dimension_focus: "specificity",
    tags: ["debugging", "react", "state-management"],
  },
  {
    title: "Long-Form Article Outline and Draft",
    description:
      "Generate a structured article with clear constraints on tone, length, audience, and format.",
    template_text: `Write a 1500-word article titled "Why Most Teams Fail at Code Reviews (And How to Fix It)" for a technical blog targeting mid-level software engineers. Structure: 1) Hook — a relatable scenario of a bad code review experience (2 paragraphs). 2) The 3 main failure modes: rubber-stamping, nitpicking style over substance, and delayed reviews blocking PRs. For each, explain why it happens and give a concrete counter-practice. 3) A "Code Review Checklist" section with 8 items formatted as a numbered list. 4) Closing — tie back to the opening scenario, showing how the practices would change the outcome. Tone: conversational but authoritative, similar to Dan Abramov's writing style. Avoid: generic advice like "communicate better," corporate buzzwords, and AI-generated filler phrases. Include one specific anecdote or data point per section.`,
    category: "writing",
    dimension_focus: "taskDecomposition",
    tags: ["article", "technical-writing", "blog"],
  },
  {
    title: "Email Sequence for Product Launch",
    description:
      "Create a multi-email sequence with specific tone, timing, and conversion goals.",
    template_text: `Write a 3-email launch sequence for a developer productivity tool priced at $12/month. Audience: individual developers who have signed up for a free trial. Sequence: Email 1 (Day 1, "Welcome") — introduce the 3 core features with one concrete before/after example each, include a CTA to complete onboarding. Email 2 (Day 3, "Value proof") — share a specific metric ("users save an average of 4.2 hours/week") and include a testimonial-style quote, CTA to upgrade. Email 3 (Day 7, "Trial ending") — create urgency without being pushy, recap what they'll lose, offer a 20% first-month discount with code LAUNCH20, CTA to upgrade. For each email: subject line (under 50 chars), preview text (under 90 chars), body (150-200 words), and one primary CTA button text. Tone: friendly, developer-to-developer, no exclamation marks, no "Hey [Name]!" openers.`,
    category: "writing",
    dimension_focus: "outputSpecification",
    tags: ["email", "copywriting", "saas", "launch"],
  },
  {
    title: "Systematic Literature Review Query",
    description:
      "Conduct structured research with specific methodology, source requirements, and output format.",
    template_text: `Conduct a systematic analysis of the current approaches to LLM evaluation benchmarks. Scope: Focus on benchmarks published or significantly updated between 2023-2025 that measure reasoning, code generation, or instruction following. For each benchmark, provide: 1) Name and organization, 2) What capability it measures, 3) Methodology (human eval, automated, hybrid), 4) Known limitations or criticisms, 5) Notable model performance trends. Organize findings into three sections: A) Benchmarks that are widely adopted and why, B) Emerging benchmarks addressing gaps in existing ones, C) Open problems in LLM evaluation that no current benchmark addresses well. Conclude with a comparison table (benchmark × capability × methodology × adoption level) and your assessment of which 3 benchmarks a researcher should prioritize when evaluating a new model. Cite specific papers or official documentation where possible.`,
    category: "research",
    dimension_focus: "taskDecomposition",
    tags: ["literature-review", "llm", "benchmarks", "ai-research"],
  },
  {
    title: "Competitive Analysis Framework",
    description:
      "Research competitors with specific dimensions of comparison and structured deliverable format.",
    template_text: `Analyze the competitive landscape for AI-powered code completion tools. Compare: GitHub Copilot, Cursor, Cody (Sourcegraph), Codeium, and Tabnine. For each competitor, research and document: 1) Pricing tiers (free/pro/enterprise with exact prices), 2) Supported IDEs and languages, 3) Key differentiating features (context window size, codebase indexing, chat capabilities), 4) Privacy/data handling policy (does code leave the machine?), 5) Enterprise adoption signals (notable customers, SOC 2 compliance). Deliverables: A) Feature comparison matrix (tool × feature with checkmarks/details), B) Pricing comparison table, C) SWOT analysis for each tool (2-3 bullet points per quadrant), D) Summary of market positioning — who is targeting hobbyists vs. enterprises vs. specific niches. Focus on verifiable facts; clearly mark any inferences or estimates with [estimate].`,
    category: "research",
    dimension_focus: "specificity",
    tags: ["competitive-analysis", "market-research", "developer-tools"],
  },
  {
    title: "Data Analysis Pipeline Specification",
    description:
      "Define a complete data analysis task with input format, processing steps, and visualization requirements.",
    template_text: `Analyze this dataset of user engagement metrics (CSV with columns: user_id, signup_date, daily_active_minutes, features_used, subscription_tier, churn_date). Perform the following analyses: 1) Cohort analysis — group users by signup month, calculate retention rates at 7, 14, 30, 60, 90 days. Present as a retention matrix. 2) Feature correlation — identify which features_used patterns correlate most strongly with 90-day retention. Use chi-squared or mutual information. 3) Churn prediction signals — find the top 5 behavioral indicators that precede churn within 14 days, ranked by predictive power. 4) Tier migration analysis — what percentage of users upgrade vs downgrade vs stay, and what behaviors distinguish upgraders? For each analysis, provide: the Python code (pandas + scipy/sklearn), a text summary of findings, and a description of the visualization you'd create (chart type, axes, key annotations). Flag any assumptions about missing data handling.`,
    category: "analysis",
    dimension_focus: "taskDecomposition",
    tags: ["data-analysis", "python", "cohort", "churn"],
  },
  {
    title: "Creative Worldbuilding for Fiction",
    description:
      "Generate rich creative content with specific constraints, internal consistency rules, and iterative refinement.",
    template_text: `Create a detailed setting for a science fiction story set on a generation ship 340 years into a 500-year voyage. Constraints: 1) The ship's population is exactly 12,000 people with strict population controls. 2) Original mission records have been partially corrupted, creating competing historical narratives. 3) The ship uses a rotating habitat ring for gravity — engineering limitations mean only 0.7g. 4) Three distinct cultural groups have emerged, each with different interpretations of the mission's purpose. For each cultural group, provide: name, population percentage, core beliefs about the mission, governance structure, distinctive customs or language drift, and their relationship with the other two groups. Then describe: the ship's physical layout (5 key zones with their function and which group controls them), one brewing conflict that could drive a novel's plot, and three specific sensory details that make daily life feel real and different from Earth. Avoid: utopian or dystopian extremes — the society should feel messy and human.`,
    category: "creative",
    dimension_focus: "contextEngineering",
    tags: ["worldbuilding", "sci-fi", "fiction", "creative-writing"],
  },
  {
    title: "Quarterly Business Review Preparation",
    description:
      "Structure a complete QBR with data requirements, narrative arc, and stakeholder-specific sections.",
    template_text: `Prepare a Quarterly Business Review presentation for Q4 2025 for a B2B SaaS company (ARR: $2.4M, 180 customers, 12-person team). The audience is the board of directors (3 investors, 2 independent members). Structure the QBR as follows: 1) Executive Summary — 3-bullet TL;DR of the quarter. 2) Key Metrics dashboard — ARR, MRR growth rate, net revenue retention, CAC, LTV, LTV:CAC ratio, runway months. For each metric, show: current value, change from last quarter, and whether it's above/below plan with a brief explanation for any variance >10%. 3) Customer Health — new logos, churned accounts, expansion revenue, NPS score. Highlight the top 3 wins and top 3 risks by account name. 4) Product — features shipped, adoption rates for top 3 features, technical debt status. 5) Team — headcount changes, key hires needed, burn rate per department. 6) Next quarter priorities — 3 OKRs with measurable key results. For each slide, provide: the headline (assertion, not topic), 2-4 bullet points, and notes on what data I need to pull. Format as a slide-by-slide outline.`,
    category: "business",
    dimension_focus: "outputSpecification",
    tags: ["qbr", "saas", "board-meeting", "presentation"],
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_CATEGORIES = [
  "coding",
  "writing",
  "research",
  "analysis",
  "creative",
  "business",
];

const VALID_DIMENSIONS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ensureSeedData(supabase: any) {
  // Check if any templates exist
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { count } = await (supabase.from("prompt_templates") as any)
    .select("id", { count: "exact", head: true });

  if (count && count > 0) return;

  // Score each seed template and insert
  const rows = SEED_TEMPLATES.map((tpl) => {
    const score = scorePrompt(tpl.template_text);
    return {
      ...tpl,
      avg_aes: score.overall,
      times_used: Math.floor(Math.random() * 80) + 20,
      times_forked: Math.floor(Math.random() * 30) + 5,
      user_id: null, // system-created seed templates
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("prompt_templates") as any).insert(rows);
}

// ---------------------------------------------------------------------------
// GET /api/templates — list templates with optional filters
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // Seed data on first access
    await ensureSeedData(supabase);

    const url = new URL(request.url);
    const category = url.searchParams.get("category");
    const dimension = url.searchParams.get("dimension");
    const sort = url.searchParams.get("sort") ?? "popular";
    const limit = Math.min(
      Math.max(1, parseInt(url.searchParams.get("limit") ?? "50", 10) || 50),
      200
    );
    const offset = Math.max(
      0,
      parseInt(url.searchParams.get("offset") ?? "0", 10) || 0
    );

    // Build query
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query = (supabase.from("prompt_templates") as any).select(
      "id, title, description, template_text, category, dimension_focus, tags, avg_aes, times_used, times_forked, created_at",
      { count: "exact" }
    );

    if (category && VALID_CATEGORIES.includes(category)) {
      query = query.eq("category", category);
    }

    if (dimension && VALID_DIMENSIONS.includes(dimension)) {
      query = query.eq("dimension_focus", dimension);
    }

    // Sorting
    if (sort === "newest") {
      query = query.order("created_at", { ascending: false });
    } else if (sort === "highest_score") {
      query = query.order("avg_aes", { ascending: false });
    } else {
      // popular — sort by times_used
      query = query.order("times_used", { ascending: false });
    }

    query = query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;

    if (error) {
      console.error("Templates GET error:", error);
      return NextResponse.json(
        { error: "Failed to fetch templates" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      templates: data ?? [],
      total: count ?? 0,
    });
  } catch (err) {
    console.error("Templates API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// POST /api/templates — submit a new template (auth required)
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success: rateLimitOk } = await rateLimitDb(request, { window: 300, max: 10 });
  if (!rateLimitOk)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // Auth via cookies (webapp) or Bearer token (extension/CLI)
    let userId: string | null = null;

    const authHeader = request.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const accessToken = authHeader.slice(7);
      const supabaseAuth = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
      );
      const {
        data: { user },
        error: authError,
      } = await supabaseAuth.auth.getUser(accessToken);
      if (authError || !user)
        return NextResponse.json(
          { error: "Invalid or expired token" },
          { status: 401 }
        );
      userId = user.id;
    } else {
      // Cookie-based auth
      const cookieStore = await cookies();
      const supabaseCookie = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          cookies: {
            getAll() {
              return cookieStore.getAll();
            },
            setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
              try {
                cookiesToSet.forEach(({ name, value, options }) =>
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  cookieStore.set(name, value, options as any)
                );
              } catch {}
            },
          },
        }
      );
      const {
        data: { user },
      } = await supabaseCookie.auth.getUser();
      if (!user)
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      userId = user.id;
    }

    // Parse and validate body
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const title = (body.title as string)?.trim();
    const description = (body.description as string)?.trim();
    const template_text = (body.template_text as string)?.trim();
    const category = body.category as string;
    const dimension_focus = body.dimension_focus as string;
    const tags = body.tags as string[] | undefined;

    // Validation
    if (!title || title.length < 3 || title.length > 120) {
      return NextResponse.json(
        { error: "Title must be 3-120 characters" },
        { status: 400 }
      );
    }

    if (!description || description.length < 10 || description.length > 500) {
      return NextResponse.json(
        { error: "Description must be 10-500 characters" },
        { status: 400 }
      );
    }

    if (
      !template_text ||
      template_text.length < 50 ||
      template_text.length > 10000
    ) {
      return NextResponse.json(
        { error: "Template text must be 50-10,000 characters" },
        { status: 400 }
      );
    }

    if (!category || !VALID_CATEGORIES.includes(category)) {
      return NextResponse.json(
        { error: `Category must be one of: ${VALID_CATEGORIES.join(", ")}` },
        { status: 400 }
      );
    }

    if (!dimension_focus || !VALID_DIMENSIONS.includes(dimension_focus)) {
      return NextResponse.json(
        {
          error: `Dimension focus must be one of: ${VALID_DIMENSIONS.join(", ")}`,
        },
        { status: 400 }
      );
    }

    if (tags && (!Array.isArray(tags) || tags.length > 10)) {
      return NextResponse.json(
        { error: "Tags must be an array of up to 10 strings" },
        { status: 400 }
      );
    }
    if (tags && tags.some((t: unknown) => typeof t !== "string" || t.length > 50)) {
      return NextResponse.json(
        { error: "Each tag must be a string of at most 50 characters" },
        { status: 400 }
      );
    }

    // Score the template
    const score = scorePrompt(template_text);

    // Insert using service role (bypasses RLS)
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase.from("prompt_templates") as any)
      .insert({
        title,
        description,
        template_text,
        category,
        dimension_focus,
        tags: tags ?? [],
        avg_aes: score.overall,
        times_used: 0,
        times_forked: 0,
        user_id: userId,
      })
      .select()
      .single();

    if (error) {
      console.error("Templates POST error:", error);
      return NextResponse.json(
        { error: "Failed to create template" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, template: data }, { status: 201 });
  } catch (err) {
    console.error("Templates API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
