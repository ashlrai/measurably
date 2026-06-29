import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import type { TournamentBracket, TournamentRound, TournamentMatch } from "@/lib/leaderboard/duel-matchmaking";

const VALID_STATUSES = ["pending", "active", "completed"] as const;

function authenticatedClient(accessToken: string) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// GET /api/duels/tournaments — list active tournaments + user bracket status
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = authenticatedClient(accessToken);

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // Parse query params
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status") ?? "active";
    const status = VALID_STATUSES.includes(rawStatus as (typeof VALID_STATUSES)[number])
      ? rawStatus
      : "active";
    const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "20", 10), 50);

    // Fetch tournaments
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: tournaments, error: tErr } = await (supabase.from("tournaments") as any)
      .select("*")
      .eq("status", status)
      .order("starts_at", { ascending: false })
      .limit(limit);

    if (tErr) throw tErr;

    const tournamentList = (tournaments ?? []) as Array<{
      id: string;
      name: string;
      type: string;
      status: string;
      dimension: string;
      starts_at: string;
      ends_at: string;
      participant_count: number;
      created_at: string;
    }>;

    if (tournamentList.length === 0) {
      return NextResponse.json({ tournaments: [], user_participation: [] });
    }

    const tournamentIds = tournamentList.map((t) => t.id);

    // Fetch round-1 matches for these tournaments
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: matchData } = await (supabase.from("tournament_matches") as any)
      .select("*")
      .in("tournament_id", tournamentIds)
      .order("round_number", { ascending: true });

    const matchesByTournament = new Map<string, TournamentMatch[]>();
    for (const m of (matchData ?? []) as Array<{
      tournament_id: string;
      match_id: string;
      round_number: number;
      seed_a: number;
      seed_b: number;
      player_a_id: string | null;
      player_b_id: string | null;
      winner_id: string | null;
      duel_id: string | null;
      status: string;
    }>) {
      const existing = matchesByTournament.get(m.tournament_id) ?? [];
      existing.push({
        match_id: m.match_id,
        seed_a: m.seed_a,
        seed_b: m.seed_b,
        player_a_id: m.player_a_id,
        player_b_id: m.player_b_id,
        winner_id: m.winner_id,
        duel_id: m.duel_id,
        status: m.status as TournamentMatch["status"],
      });
      matchesByTournament.set(m.tournament_id, existing);
    }

    // Fetch user's participation in these tournaments
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: participationData } = await (supabase.from("tournament_participants") as any)
      .select("tournament_id, seed, eliminated")
      .eq("user_id", user.id)
      .in("tournament_id", tournamentIds);

    const userParticipation = new Map<string, { seed: number; eliminated: boolean }>();
    for (const p of (participationData ?? []) as Array<{ tournament_id: string; seed: number; eliminated: boolean }>) {
      userParticipation.set(p.tournament_id, { seed: p.seed, eliminated: p.eliminated });
    }

    // Build response
    const enriched: Array<TournamentBracket & { user_seed?: number; user_eliminated?: boolean }> =
      tournamentList.map((t) => {
        const allMatches = matchesByTournament.get(t.id) ?? [];

        // Group by round
        const roundMap = new Map<number, TournamentMatch[]>();
        for (const m of allMatches) {
          // We only stored round_number in the DB; re-extract from match_id pattern
          const roundMatch = m.match_id.match(/-r(\d+)-/);
          const rn = roundMatch ? parseInt(roundMatch[1], 10) : 1;
          const arr = roundMap.get(rn) ?? [];
          arr.push(m);
          roundMap.set(rn, arr);
        }

        const rounds: TournamentRound[] = Array.from(roundMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([rn, matches]) => ({ round_number: rn, matches }));

        const participation = userParticipation.get(t.id);

        return {
          id: t.id,
          name: t.name,
          type: t.type as TournamentBracket["type"],
          status: t.status as TournamentBracket["status"],
          dimension: t.dimension,
          starts_at: t.starts_at,
          ends_at: t.ends_at,
          participant_count: t.participant_count,
          rounds,
          created_at: t.created_at,
          ...(participation
            ? { user_seed: participation.seed, user_eliminated: participation.eliminated }
            : {}),
        };
      });

    return NextResponse.json({
      tournaments: enriched,
      user_participation: Array.from(userParticipation.entries()).map(([tId, p]) => ({
        tournament_id: tId,
        ...p,
      })),
    });
  } catch (err) {
    console.error("Tournaments API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
