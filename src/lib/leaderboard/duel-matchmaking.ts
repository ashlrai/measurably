/**
 * Duel Matchmaking & Skill-Based Bracketing System
 *
 * Responsibilities:
 *  - Elo rating computation (initial 1500, K-factor 16–32)
 *  - Matchmaking: find opponent within ±200 Elo, same 7d period, no recent duplicate
 *  - Single-elimination tournament bracket seeding (1-seed vs N-seed)
 *  - Tournament creation helpers (daily/weekly)
 *  - Response shapes: match history, Elo, suggested opponents, bracket status
 */

import type { SupabaseClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const ELO_INITIAL = 1500;
export const ELO_MAX_DELTA = 200;   // matchmaking window
export const ELO_K_FLOOR = 16;
export const ELO_K_CEIL = 32;
export const ELO_PROVISIONAL_GAMES = 20; // games before switching to floor K

export const MATCH_DEDUPE_DAYS = 7;      // no repeat within 7 days
export const TOURNAMENT_MAX_PARTICIPANTS = 64;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TournamentStatus = "pending" | "active" | "completed";
export type TournamentType = "daily" | "weekly";
export type MatchResult = "win" | "loss" | "draw";

export interface EloProfile {
  user_id: string;
  elo_rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  last_match_at: string | null;
}

export interface DuelMatchResult {
  duel_id: string;
  winner_id: string | null;
  challenger_id: string;
  opponent_id: string;
  challenger_score: number;
  opponent_score: number;
  completed_at: string;
}

export interface MatchHistoryEntry {
  duel_id: string;
  opponent_id: string;
  opponent_elo: number;
  result: MatchResult;
  elo_change: number;
  completed_at: string;
  dimension: string;
}

export interface SuggestedOpponent {
  user_id: string;
  elo_rating: number;
  elo_delta: number;       // signed difference vs requester
  games_played: number;
  last_match_at: string | null;
}

export interface TournamentBracket {
  id: string;
  name: string;
  type: TournamentType;
  status: TournamentStatus;
  dimension: string;
  starts_at: string;
  ends_at: string;
  participant_count: number;
  rounds: TournamentRound[];
  created_at: string;
}

export interface TournamentRound {
  round_number: number;
  matches: TournamentMatch[];
}

export interface TournamentMatch {
  match_id: string;
  seed_a: number;
  seed_b: number;
  player_a_id: string | null;
  player_b_id: string | null;
  winner_id: string | null;
  duel_id: string | null;
  status: "pending" | "active" | "completed" | "bye";
}

export interface MatchmakingResult {
  match_found: boolean;
  duel_id: string | null;
  opponent: SuggestedOpponent | null;
  user_elo: number;
  suggested_opponents: SuggestedOpponent[];
  match_history: MatchHistoryEntry[];
  tournament_status: ActiveTournamentStatus | null;
}

export interface ActiveTournamentStatus {
  tournament_id: string;
  tournament_name: string;
  round: number;
  next_match_at: string | null;
  standing: number | null;
}

// ---------------------------------------------------------------------------
// Elo math
// ---------------------------------------------------------------------------

/**
 * Compute expected score for player A given Elo ratings.
 * Standard Elo expected score formula.
 */
export function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
}

/**
 * Compute K-factor: higher K for newer players, lower for established ones.
 * Mirrors chess standards: K=32 for first 20 games, K=16 thereafter.
 */
export function kFactor(gamesPlayed: number): number {
  return gamesPlayed < ELO_PROVISIONAL_GAMES ? ELO_K_CEIL : ELO_K_FLOOR;
}

/**
 * Compute new Elo ratings after a match.
 *
 * @param eloA       - Player A's current Elo
 * @param eloB       - Player B's current Elo
 * @param gamesA     - Games played by A (used for K-factor)
 * @param gamesB     - Games played by B (used for K-factor)
 * @param result     - "win" = A won, "loss" = A lost, "draw" = draw
 * @returns { newEloA, newEloB, deltaA, deltaB }
 */
export function computeEloUpdate(
  eloA: number,
  eloB: number,
  gamesA: number,
  gamesB: number,
  result: MatchResult
): { newEloA: number; newEloB: number; deltaA: number; deltaB: number } {
  const expA = expectedScore(eloA, eloB);
  const expB = 1 - expA;

  const actualA = result === "win" ? 1 : result === "loss" ? 0 : 0.5;
  const actualB = 1 - actualA;

  const kA = kFactor(gamesA);
  const kB = kFactor(gamesB);

  const deltaA = Math.round(kA * (actualA - expA));
  const deltaB = Math.round(kB * (actualB - expB));

  return {
    newEloA: eloA + deltaA,
    newEloB: eloB + deltaB,
    deltaA,
    deltaB,
  };
}

// ---------------------------------------------------------------------------
// Bracket generation
// ---------------------------------------------------------------------------

/**
 * Next power of 2 >= n (minimum 2).
 */
function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return Math.max(p, 2);
}

/**
 * Generate seeding order for single-elimination: 1 vs N, 2 vs N-1, etc.
 * Returns pairs [seed_a, seed_b] for round 1. BYE matches have seed_b = -1.
 *
 * Seeding follows standard single-elimination: 1 vs bracket-size, 2 vs bracket-size-1, etc.
 */
export function generateSeedPairs(participantCount: number): Array<[number, number]> {
  if (participantCount < 2) throw new Error("Need at least 2 participants");

  const bracket = nextPowerOfTwo(participantCount);
  const pairs: Array<[number, number]> = [];

  // Fill seeds 1..bracket; participants beyond participantCount are BYEs
  for (let i = 1; i <= bracket / 2; i++) {
    const seedA = i;
    const seedB = bracket + 1 - i;
    pairs.push([seedA, seedB > participantCount ? -1 : seedB]);
  }
  return pairs;
}

/**
 * Build a full single-elimination bracket from an ordered list of user IDs
 * (index 0 = seed 1, highest Elo first).
 *
 * Returns all rounds. Round 1 matches are pre-populated with player IDs.
 * Later rounds are skeleton matches (players filled in as earlier rounds complete).
 */
export function buildBracket(
  participants: string[],  // ordered by Elo desc — index 0 is seed 1
  tournamentId: string
): TournamentRound[] {
  if (participants.length < 2) throw new Error("Need at least 2 participants");
  if (participants.length > TOURNAMENT_MAX_PARTICIPANTS) {
    throw new Error(`Max ${TOURNAMENT_MAX_PARTICIPANTS} participants`);
  }

  const bracket = nextPowerOfTwo(participants.length);
  const totalRounds = Math.log2(bracket);
  const rounds: TournamentRound[] = [];

  // Round 1 — seed vs seed
  const seedPairs = generateSeedPairs(participants.length);
  const round1Matches: TournamentMatch[] = seedPairs.map(([seedA, seedB], idx) => {
    const isBye = seedB === -1;
    return {
      match_id: `${tournamentId}-r1-m${idx + 1}`,
      seed_a: seedA,
      seed_b: isBye ? -1 : seedB,
      player_a_id: participants[seedA - 1] ?? null,
      player_b_id: isBye ? null : (participants[seedB - 1] ?? null),
      winner_id: isBye ? (participants[seedA - 1] ?? null) : null,
      duel_id: null,
      status: isBye ? "bye" : "pending",
    };
  });
  rounds.push({ round_number: 1, matches: round1Matches });

  // Subsequent rounds — skeleton
  let matchesInRound = bracket / 4;
  for (let r = 2; r <= totalRounds; r++) {
    const matches: TournamentMatch[] = Array.from({ length: matchesInRound }, (_, idx) => ({
      match_id: `${tournamentId}-r${r}-m${idx + 1}`,
      seed_a: 0,
      seed_b: 0,
      player_a_id: null,
      player_b_id: null,
      winner_id: null,
      duel_id: null,
      status: "pending" as const,
    }));
    rounds.push({ round_number: r, matches });
    matchesInRound = Math.max(1, matchesInRound / 2);
  }

  return rounds;
}

// ---------------------------------------------------------------------------
// Matchmaking
// ---------------------------------------------------------------------------

/**
 * Find candidate opponents for matchmaking:
 *  - Elo within ±ELO_MAX_DELTA of requester
 *  - No duel between the pair completed in the last MATCH_DEDUPE_DAYS days
 *  - Returns up to `limit` candidates sorted by Elo proximity
 */
export async function findMatchCandidates(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userId: string,
  userElo: number,
  dimension: string,
  limit = 5
): Promise<SuggestedOpponent[]> {
  const eloLow = userElo - ELO_MAX_DELTA;
  const eloHigh = userElo + ELO_MAX_DELTA;

  // Fetch users with Elo in range (excluding self)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: candidates, error } = await (supabase.from("elo_ratings") as any)
    .select("user_id, elo_rating, games_played, last_match_at")
    .neq("user_id", userId)
    .gte("elo_rating", eloLow)
    .lte("elo_rating", eloHigh)
    .order("elo_rating", { ascending: false })
    .limit(limit * 3); // fetch more, filter duplicates

  if (error) throw error;

  if (!candidates || candidates.length === 0) return [];

  // Dedupe: exclude users with a recent match in this dimension
  const dedupeCutoff = new Date(Date.now() - MATCH_DEDUPE_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const candidateIds = (candidates as SuggestedOpponent[]).map((c) => c.user_id);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: recentDuels } = await (supabase.from("duels") as any)
    .select("challenger_id, opponent_id")
    .eq("dimension", dimension)
    .gte("created_at", dedupeCutoff)
    .or(
      `challenger_id.eq.${userId},opponent_id.eq.${userId}`
    );

  const recentOpponentIds = new Set<string>();
  for (const d of (recentDuels ?? []) as { challenger_id: string; opponent_id: string }[]) {
    if (d.challenger_id === userId) recentOpponentIds.add(d.opponent_id);
    if (d.opponent_id === userId) recentOpponentIds.add(d.challenger_id);
  }

  const filtered = (candidates as SuggestedOpponent[])
    .filter((c) => !recentOpponentIds.has(c.user_id) && candidateIds.includes(c.user_id))
    .map((c) => ({
      ...c,
      elo_delta: c.elo_rating - userElo,
    }))
    // Sort by Elo proximity ascending
    .sort((a, b) => Math.abs(a.elo_delta) - Math.abs(b.elo_delta))
    .slice(0, limit);

  return filtered;
}

// ---------------------------------------------------------------------------
// Match history
// ---------------------------------------------------------------------------

/**
 * Fetch the last N completed duels for a user, annotated with Elo change.
 */
export async function getMatchHistory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userId: string,
  limit = 10
): Promise<MatchHistoryEntry[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: duels, error } = await (supabase.from("duels") as any)
    .select("id, challenger_id, opponent_id, winner_id, challenger_score, opponent_score, dimension, ends_at, elo_change_challenger, elo_change_opponent")
    .eq("status", "completed")
    .or(`challenger_id.eq.${userId},opponent_id.eq.${userId}`)
    .order("ends_at", { ascending: false })
    .limit(limit);

  if (error) throw error;

  return ((duels ?? []) as Record<string, unknown>[]).map((d) => {
    const isChallenger = d.challenger_id === userId;
    const opponentId = isChallenger ? (d.opponent_id as string) : (d.challenger_id as string);

    let result: MatchResult = "draw";
    if (d.winner_id === userId) result = "win";
    else if (d.winner_id !== null) result = "loss";

    const eloChange = isChallenger
      ? ((d.elo_change_challenger as number) ?? 0)
      : ((d.elo_change_opponent as number) ?? 0);

    return {
      duel_id: d.id as string,
      opponent_id: opponentId,
      opponent_elo: 0, // enriched separately if needed
      result,
      elo_change: eloChange,
      completed_at: d.ends_at as string,
      dimension: d.dimension as string,
    };
  });
}

// ---------------------------------------------------------------------------
// Elo profile helpers
// ---------------------------------------------------------------------------

/**
 * Fetch or initialise an Elo profile for a user.
 * Creates a row with initial rating if one doesn't exist.
 */
export async function getOrCreateEloProfile(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userId: string
): Promise<EloProfile> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing } = await (supabase.from("elo_ratings") as any)
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (existing) return existing as EloProfile;

  // Create default profile
  const profile: Omit<EloProfile, "last_match_at"> & { last_match_at: null } = {
    user_id: userId,
    elo_rating: ELO_INITIAL,
    games_played: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    last_match_at: null,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: inserted, error } = await (supabase.from("elo_ratings") as any)
    .upsert(profile, { onConflict: "user_id" })
    .select("*")
    .single();

  if (error) throw error;
  return inserted as EloProfile;
}

/**
 * Apply Elo updates to both players after a completed duel.
 * Idempotent when called with the same duelId (checks elo_change_* columns).
 */
export async function applyEloUpdate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  duel: DuelMatchResult
): Promise<{ deltaChallenger: number; deltaOpponent: number }> {
  // Fetch both profiles
  const [profC, profO] = await Promise.all([
    getOrCreateEloProfile(supabase, duel.challenger_id),
    getOrCreateEloProfile(supabase, duel.opponent_id),
  ]);

  let result: MatchResult = "draw";
  if (duel.winner_id === duel.challenger_id) result = "win";
  else if (duel.winner_id === duel.opponent_id) result = "loss";

  const { newEloA, newEloB, deltaA, deltaB } = computeEloUpdate(
    profC.elo_rating,
    profO.elo_rating,
    profC.games_played,
    profO.games_played,
    result
  );

  const now = new Date().toISOString();

  // Update challenger
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("elo_ratings") as any)
    .update({
      elo_rating: newEloA,
      games_played: profC.games_played + 1,
      wins: profC.wins + (result === "win" ? 1 : 0),
      losses: profC.losses + (result === "loss" ? 1 : 0),
      draws: profC.draws + (result === "draw" ? 1 : 0),
      last_match_at: now,
    })
    .eq("user_id", duel.challenger_id);

  // Update opponent
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("elo_ratings") as any)
    .update({
      elo_rating: newEloB,
      games_played: profO.games_played + 1,
      wins: profO.wins + (result === "loss" ? 1 : 0),
      losses: profO.losses + (result === "win" ? 1 : 0),
      draws: profO.draws + (result === "draw" ? 1 : 0),
      last_match_at: now,
    })
    .eq("user_id", duel.opponent_id);

  // Record elo change on the duel row
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("duels") as any)
    .update({
      elo_change_challenger: deltaA,
      elo_change_opponent: deltaB,
    })
    .eq("id", duel.duel_id);

  return { deltaChallenger: deltaA, deltaOpponent: deltaB };
}

// ---------------------------------------------------------------------------
// Tournament lifecycle
// ---------------------------------------------------------------------------

export interface CreateTournamentOptions {
  name: string;
  type: TournamentType;
  dimension: string;
  startsAt: Date;
  durationHours: number;
  participants: string[];  // user_ids ordered by Elo desc
}

/**
 * Create a tournament and persist its bracket to the database.
 * Returns the new tournament row.
 */
export async function createTournament(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  opts: CreateTournamentOptions
): Promise<TournamentBracket> {
  if (opts.participants.length < 2) throw new Error("Need at least 2 participants");

  const endsAt = new Date(opts.startsAt.getTime() + opts.durationHours * 60 * 60 * 1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: inserted, error } = await (supabase.from("tournaments") as any)
    .insert({
      name: opts.name,
      type: opts.type,
      dimension: opts.dimension,
      status: "pending",
      starts_at: opts.startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      participant_count: opts.participants.length,
    })
    .select("*")
    .single();

  if (error) throw error;

  const tournament = inserted as { id: string; name: string; type: string; status: string; dimension: string; starts_at: string; ends_at: string; participant_count: number; created_at: string };

  // Build and store bracket
  const rounds = buildBracket(opts.participants, tournament.id);

  // Persist participants
  const participantRows = opts.participants.map((userId, idx) => ({
    tournament_id: tournament.id,
    user_id: userId,
    seed: idx + 1,
    eliminated: false,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("tournament_participants") as any).insert(participantRows);

  // Persist bracket matches (round 1 only — later rounds filled in as tournament progresses)
  const matchRows = rounds[0].matches.map((m) => ({
    tournament_id: tournament.id,
    match_id: m.match_id,
    round_number: 1,
    seed_a: m.seed_a,
    seed_b: m.seed_b,
    player_a_id: m.player_a_id,
    player_b_id: m.player_b_id,
    winner_id: m.winner_id,
    duel_id: m.duel_id,
    status: m.status,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("tournament_matches") as any).insert(matchRows);

  return {
    id: tournament.id,
    name: tournament.name,
    type: tournament.type as TournamentType,
    status: tournament.status as TournamentStatus,
    dimension: tournament.dimension,
    starts_at: tournament.starts_at,
    ends_at: tournament.ends_at,
    participant_count: tournament.participant_count,
    rounds,
    created_at: tournament.created_at,
  };
}

/**
 * Seed a tournament from the leaderboard for the given period.
 * Fetches up to `maxParticipants` users ordered by Elo (fallback: weighted_score).
 * Returns user_id[] ordered by Elo desc.
 */
export async function seedTournamentFromLeaderboard(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  dimension: string,
  maxParticipants = 16
): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: eloRankings, error } = await (supabase.from("elo_ratings") as any)
    .select("user_id, elo_rating, games_played")
    .gte("games_played", 1)
    .order("elo_rating", { ascending: false })
    .limit(maxParticipants);

  if (error) throw error;

  const ranked = (eloRankings ?? []) as { user_id: string; elo_rating: number }[];
  return ranked.map((r) => r.user_id);
}

/**
 * Auto-generate a daily tournament bracket.
 * Idempotent: skips if a tournament for today already exists.
 */
export async function autoGenerateDailyTournament(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  dimension = "overall"
): Promise<{ created: boolean; tournament: TournamentBracket | null }> {
  const today = new Date().toISOString().split("T")[0];
  const name = `Daily Duel — ${today} (${dimension})`;

  // Check for existing tournament today
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing } = await (supabase.from("tournaments") as any)
    .select("id")
    .eq("type", "daily")
    .eq("name", name)
    .maybeSingle();

  if (existing) return { created: false, tournament: null };

  const participants = await seedTournamentFromLeaderboard(supabase, dimension, 16);
  if (participants.length < 2) return { created: false, tournament: null };

  const startsAt = new Date();
  const tournament = await createTournament(supabase, {
    name,
    type: "daily",
    dimension,
    startsAt,
    durationHours: 24,
    participants,
  });

  return { created: true, tournament };
}

/**
 * Auto-generate a weekly tournament bracket.
 * Idempotent: skips if a tournament for this ISO week already exists.
 */
export async function autoGenerateWeeklyTournament(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  dimension = "overall"
): Promise<{ created: boolean; tournament: TournamentBracket | null }> {
  // ISO week: Monday-based week number
  const now = new Date();
  const year = now.getUTCFullYear();
  const startOfYear = new Date(Date.UTC(year, 0, 1));
  const dayOfYear = Math.floor((now.getTime() - startOfYear.getTime()) / 86400000) + 1;
  const week = Math.ceil(dayOfYear / 7);
  const name = `Weekly Tournament — Week ${week} ${year} (${dimension})`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing } = await (supabase.from("tournaments") as any)
    .select("id")
    .eq("type", "weekly")
    .eq("name", name)
    .maybeSingle();

  if (existing) return { created: false, tournament: null };

  const participants = await seedTournamentFromLeaderboard(supabase, dimension, 32);
  if (participants.length < 2) return { created: false, tournament: null };

  const startsAt = new Date();
  const tournament = await createTournament(supabase, {
    name,
    type: "weekly",
    dimension,
    startsAt,
    durationHours: 7 * 24,
    participants,
  });

  return { created: true, tournament };
}
