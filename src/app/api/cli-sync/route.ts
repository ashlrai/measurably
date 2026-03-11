import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { insertInteraction, upsertDailyMetrics } from '@/lib/supabase/queries';
import { rateLimitDb } from '@/lib/rate-limit-db';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CLIInteraction {
  sessionId: string;
  tool: string;
  promptScore: number;
  tokenCount: number;
  dimensionsJson: {
    specificity: number;
    contextEngineering: number;
    taskDecomposition: number;
    iterationQuality: number;
    tokenEfficiency: number;
    outputSpecification: number;
  };
  timestamp?: string;
  uuid?: string;
  promptText?: string; // Truncated, for display only
}

// Required dimension keys for validation
const REQUIRED_DIMS = [
  'specificity', 'contextEngineering', 'taskDecomposition',
  'iterationQuality', 'tokenEfficiency', 'outputSpecification',
] as const;

// ---------------------------------------------------------------------------
// POST /api/cli-sync
//
// Accepts an array of scored interactions from CLI tools (Claude Code, Codex, etc.)
// and inserts them into the database, updating sessions and daily metrics.
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  try {
    // ---------- Auth ----------
    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Missing or invalid Authorization header' },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    // Use untyped client to avoid Supabase JS v2 generic resolution issues with Insert types
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      }
    );
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401 }
      );
    }

    // ---------- Validate body ----------
    const body = await request.json();
    const { interactions } = body as { interactions?: CLIInteraction[] };

    if (!interactions || !Array.isArray(interactions) || interactions.length === 0) {
      return NextResponse.json(
        { error: 'Missing or empty interactions array' },
        { status: 400 }
      );
    }

    // Cap batch size to prevent abuse
    if (interactions.length > 500) {
      return NextResponse.json(
        { error: 'Batch size exceeds maximum of 500 interactions' },
        { status: 400 }
      );
    }

    // Validate each interaction
    for (const interaction of interactions) {
      if (!interaction.sessionId || typeof interaction.promptScore !== 'number' || !interaction.dimensionsJson) {
        return NextResponse.json(
          { error: 'Each interaction must include sessionId, promptScore, and dimensionsJson' },
          { status: 400 }
        );
      }

      // Validate promptScore bounds
      if (interaction.promptScore < 0 || interaction.promptScore > 100 || !Number.isFinite(interaction.promptScore)) {
        return NextResponse.json(
          { error: 'promptScore must be a finite number between 0 and 100' },
          { status: 400 }
        );
      }

      // Validate dimension scores
      for (const dim of REQUIRED_DIMS) {
        const val = (interaction.dimensionsJson as Record<string, unknown>)[dim];
        if (typeof val !== 'number' || val < 0 || val > 100 || !Number.isFinite(val)) {
          return NextResponse.json(
            { error: `dimensionsJson.${dim} must be a finite number between 0 and 100` },
            { status: 400 }
          );
        }
      }
    }

    // ---------- Ensure sessions exist ----------
    const sessionIds = [...new Set(interactions.map((i) => i.sessionId))];
    // Map CLI session IDs to database session IDs
    const sessionIdMap = new Map<string, string>();

    for (const sessionId of sessionIds) {
      const firstInteraction = interactions.find((i) => i.sessionId === sessionId)!;

      // Check if session already exists (by matching user + tool)
      const { data: existing } = await supabase
        .from('sessions')
        .select('id')
        .eq('user_id', user.id)
        .eq('tool', mapToolName(firstInteraction.tool))
        .limit(1)
        .maybeSingle();

      if (existing) {
        sessionIdMap.set(sessionId, existing.id);
      } else {
        // Create a new session
        const { data: newSession, error: sessionError } = await supabase
          .from('sessions')
          .insert({
            user_id: user.id,
            tool: mapToolName(firstInteraction.tool),
            started_at: firstInteraction.timestamp || new Date().toISOString(),
            prompt_count: 0,
            avg_pes: 0,
          })
          .select('id')
          .single();

        if (sessionError) {
          console.error('Session insert error:', sessionError);
        } else if (newSession) {
          sessionIdMap.set(sessionId, newSession.id);
        }
      }
    }

    // ---------- Insert interactions ----------
    let insertedCount = 0;

    for (const interaction of interactions) {
      const dbSessionId = sessionIdMap.get(interaction.sessionId);
      if (!dbSessionId) continue;

      try {
        await insertInteraction(supabase, {
          session_id: dbSessionId,
          user_id: user.id,
          tool: mapToolName(interaction.tool || 'claude-code'),
          prompt_score: interaction.promptScore,
          token_count: interaction.tokenCount || 0,
          dimensions_json: interaction.dimensionsJson,
          metadata: interaction.uuid ? { uuid: interaction.uuid, source: 'cli' } : { source: 'cli' },
        });
        insertedCount++;
      } catch (err) {
        console.error('Failed to insert interaction:', err);
        // Continue inserting other interactions
      }
    }

    // ---------- Update session stats ----------
    const dbSessionIds = [...new Set(sessionIdMap.values())];
    for (const dbSessionId of dbSessionIds) {
      try {
        const { data: sessionInteractions } = await supabase
          .from('interactions')
          .select('prompt_score')
          .eq('session_id', dbSessionId);

        const count = sessionInteractions?.length ?? 0;
        const avgPes =
          count > 0
            ? Math.round(
                (sessionInteractions ?? []).reduce(
                  (sum: number, i: { prompt_score: number }) => sum + i.prompt_score,
                  0
                ) / count
              )
            : 0;

        await supabase
          .from('sessions')
          .update({ prompt_count: count, avg_pes: avgPes })
          .eq('id', dbSessionId);
      } catch (err) {
        console.error('Failed to update session stats:', err);
      }
    }

    // ---------- Upsert daily_metrics ----------
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayStart = `${todayStr}T00:00:00.000Z`;
      const todayEnd = `${todayStr}T23:59:59.999Z`;

      const { data: todayInteractions } = await supabase
        .from('interactions')
        .select('prompt_score, token_count, tool, dimensions_json')
        .eq('user_id', user.id)
        .gte('timestamp', todayStart)
        .lte('timestamp', todayEnd);

      const allInts: Array<{
        prompt_score: number;
        token_count: number;
        tool: string;
        dimensions_json: Record<string, number> | null;
      }> = todayInteractions ?? [];
      const totalPrompts = allInts.length;
      const totalTokens = allInts.reduce((s, i) => s + (i.token_count ?? 0), 0);
      const dailyAvgPes =
        totalPrompts > 0
          ? Math.round(allInts.reduce((s, i) => s + i.prompt_score, 0) / totalPrompts)
          : 0;

      // Build tool breakdown
      const toolBreakdown: Record<string, { count: number; avg_pes: number }> = {};
      for (const int of allInts) {
        const t = int.tool ?? 'other';
        if (!toolBreakdown[t]) toolBreakdown[t] = { count: 0, avg_pes: 0 };
        toolBreakdown[t].count += 1;
        toolBreakdown[t].avg_pes += int.prompt_score;
      }
      for (const t of Object.keys(toolBreakdown)) {
        toolBreakdown[t].avg_pes = Math.round(toolBreakdown[t].avg_pes / toolBreakdown[t].count);
      }

      // Build dimension averages
      const dimSums: Record<string, number> = {};
      const dimCounts: Record<string, number> = {};
      for (const int of allInts) {
        const dims = int.dimensions_json as Record<string, number> | null;
        if (!dims) continue;
        for (const [k, v] of Object.entries(dims)) {
          dimSums[k] = (dimSums[k] ?? 0) + v;
          dimCounts[k] = (dimCounts[k] ?? 0) + 1;
        }
      }
      const dimensionAverages: Record<string, number> = {};
      for (const [k, sum] of Object.entries(dimSums)) {
        dimensionAverages[k] = Math.round(sum / (dimCounts[k] ?? 1));
      }

      await upsertDailyMetrics(supabase, user.id, todayStr, {
        total_prompts: totalPrompts,
        avg_pes: dailyAvgPes,
        total_tokens: totalTokens,
        tool_breakdown: toolBreakdown,
        dimension_averages: dimensionAverages,
      });
    } catch (err) {
      console.error('Failed to upsert daily metrics:', err);
    }

    return NextResponse.json({
      success: true,
      synced: insertedCount,
      total: interactions.length,
    });
  } catch (err) {
    console.error('CLI Sync API error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Map CLI tool names to database-compatible tool enum values.
 */
function mapToolName(tool: string): 'chatgpt' | 'claude' | 'copilot' | 'cursor' | 'gemini' | 'grok' | 'deepseek' | 'perplexity' | 'other' {
  const normalized = tool.toLowerCase();
  if (normalized.includes('claude')) return 'claude';
  if (normalized.includes('chatgpt') || normalized.includes('openai')) return 'chatgpt';
  if (normalized.includes('copilot')) return 'copilot';
  if (normalized.includes('cursor')) return 'cursor';
  if (normalized.includes('gemini')) return 'gemini';
  if (normalized.includes('grok')) return 'grok';
  if (normalized.includes('deepseek')) return 'deepseek';
  if (normalized.includes('perplexity')) return 'perplexity';
  return 'other';
}
