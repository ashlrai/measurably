import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  getOrCreateEloProfile,
  findMatchCandidates,
  getMatchHistory,
  ELO_INITIAL,
} from "@/lib/leaderboard/duel-matchmaking";

const VALID_DIMENSIONS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
  "overall",
];

function authenticatedClient(accessToken: string) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// POST /api/duels/matchmaking — request a skill-matched duel
// ---------------------------------------------------------------------------

/**
 * Request matchmaking for a new duel.
 *
 * Body: { dimension: string }
 *
 * Response:
 *   {
 *     match_found:         boolean,
 *     duel_id:             string | null,
 *     opponent:            SuggestedOpponent | null,
 *     user_elo:            number,
 *     suggested_opponents: SuggestedOpponent[],
 *     match_history:       MatchHistoryEntry[],
 *     tournament_status:   ActiveTournamentStatus | null,
 *   }
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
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

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const dimension = (body.dimension as string) ?? "overall";
    if (!VALID_DIMENSIONS.includes(dimension)) {
      return NextResponse.json(
        { error: `Invalid dimension. Must be one of: ${VALID_DIMENSIONS.join(", ")}` },
        { status: 400 }
      );
    }

    // 1. Fetch/create Elo profile for the requesting user
    const eloProfile = await getOrCreateEloProfile(supabase, user.id);

    // 2. Find match candidates
    const candidates = await findMatchCandidates(
      supabase,
      user.id,
      eloProfile.elo_rating,
      dimension,
      5
    );

    // 3. Fetch match history
    const matchHistory = await getMatchHistory(supabase, user.id, 10);

    // 4. Check for active tournament the user is participating in
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: activeTournament } = await (supabase.from("tournament_participants") as any)
      .select("tournament_id, seed, tournaments(name, status, starts_at)")
      .eq("user_id", user.id)
      .eq("tournaments.status", "active")
      .maybeSingle();

    let tournamentStatus = null;
    if (activeTournament) {
      const t = activeTournament as {
        tournament_id: string;
        seed: number;
        tournaments: { name: string; status: string; starts_at: string } | null;
      };
      if (t.tournaments) {
        tournamentStatus = {
          tournament_id: t.tournament_id,
          tournament_name: t.tournaments.name,
          round: 1,
          next_match_at: null,
          standing: t.seed,
        };
      }
    }

    // 5. Attempt auto-match: pick best candidate and create duel
    const bestMatch = candidates[0] ?? null;
    let duelId: string | null = null;

    if (bestMatch && body.auto_match === true) {
      const now = new Date();
      const endsAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7d window

      // Generate invite code
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
      const limit = Math.floor(256 / chars.length) * chars.length;
      const result: string[] = [];
      while (result.length < 8) {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        for (const b of bytes) {
          if (b < limit) result.push(chars[b % chars.length]);
          if (result.length === 8) break;
        }
      }
      const inviteCode = result.join("");

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: duel, error: duelError } = await (supabase.from("duels") as any)
        .insert({
          challenger_id: user.id,
          opponent_id: bestMatch.user_id,
          dimension,
          status: "active",
          invite_code: inviteCode,
          challenger_score: 0,
          opponent_score: 0,
          challenger_prompts: 0,
          opponent_prompts: 0,
          winner_id: null,
          starts_at: now.toISOString(),
          ends_at: endsAt.toISOString(),
          created_at: now.toISOString(),
          matchmaking_source: "auto",
        })
        .select("id")
        .single();

      if (!duelError && duel) {
        duelId = (duel as { id: string }).id;
      }
    }

    return NextResponse.json({
      match_found: duelId !== null,
      duel_id: duelId,
      opponent: bestMatch,
      user_elo: eloProfile.elo_rating,
      user_elo_initial: ELO_INITIAL,
      games_played: eloProfile.games_played,
      suggested_opponents: candidates,
      match_history: matchHistory,
      tournament_status: tournamentStatus,
    });
  } catch (err) {
    console.error("Matchmaking API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
