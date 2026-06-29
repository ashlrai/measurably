/**
 * @measurably/sdk — Leaderboard endpoints.
 * Covers GET /api/leaderboard, /api/leaderboard/divisions,
 * /api/leaderboard/percentiles, and /api/leaderboard/seasons.
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  LeaderboardResponse,
  LeaderboardQuery,
  LeaderboardDivisionsResponse,
  LeaderboardDivisionsQuery,
  LeaderboardPercentilesResponse,
  LeaderboardSeasonsResponse,
  LeaderboardEntry,
} from "../types.js";

/**
 * Leaderboard endpoints.
 */
export class LeaderboardEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * Fetch the global leaderboard for a given period and dimension.
   *
   * The response includes the top-N entries, the authenticated user's own
   * entry, and nearby entries (±5 ranks around the user).
   *
   * @param query - Optional filters: period, dimension, scoreMinimum, limit, streakFilter
   * @returns Leaderboard entries, user entry, nearby entries, and metadata
   *
   * @example
   * ```ts
   * const board = await client.leaderboard.getLeaderboard({ period: "7d", limit: 50 });
   * board.entries.forEach(e => console.log(e.handle, e.avg_aes));
   * ```
   */
  async getLeaderboard(query?: LeaderboardQuery): Promise<LeaderboardResponse> {
    const params: Record<string, string | number | boolean | undefined> = {};
    if (query?.period) params.period = query.period;
    if (query?.dimension) params.dimension = query.dimension;
    if (query?.scoreMinimum !== undefined) params.scoreMinimum = query.scoreMinimum;
    if (query?.limit !== undefined) params.limit = query.limit;
    if (query?.streakFilter) params.streakFilter = query.streakFilter;
    return this.http.get<LeaderboardResponse>("/api/leaderboard", params);
  }

  /**
   * Fetch the authenticated user's own leaderboard entry for a given period.
   *
   * Convenience wrapper around `getLeaderboard` that returns only the
   * `userEntry` field.
   *
   * @param period - Leaderboard period (default: "current")
   * @returns The user's leaderboard entry or null if not yet on the board
   *
   * @example
   * ```ts
   * const entry = await client.leaderboard.fetchLeaderboardEntry("7d");
   * if (entry) console.log(`Rank score: ${entry.avg_aes}`);
   * ```
   */
  async fetchLeaderboardEntry(
    period: LeaderboardResponse["meta"]["period"] = "current"
  ): Promise<LeaderboardEntry | null> {
    const data = await this.getLeaderboard({ period });
    return data.userEntry;
  }

  /**
   * Fetch division-based leaderboard boundaries and per-division rankings.
   *
   * @param query - Optional period, division filter, limit, season_id
   * @returns Division boundaries, per-division entries, and metadata
   *
   * @example
   * ```ts
   * const divs = await client.leaderboard.getDivisions({ period: "current" });
   * console.log(divs.boundaries?.gold);
   * ```
   */
  async getDivisions(
    query?: LeaderboardDivisionsQuery
  ): Promise<LeaderboardDivisionsResponse> {
    return this.http.post<LeaderboardDivisionsResponse>(
      "/api/leaderboard/divisions",
      query ?? {}
    );
  }

  /**
   * Fetch the authenticated user's percentile rank on the leaderboard.
   *
   * @returns Percentile rank, absolute rank, total users, and user score
   *
   * @example
   * ```ts
   * const pct = await client.leaderboard.getPercentiles();
   * console.log(`Top ${100 - pct.percentile}% of users`);
   * ```
   */
  async getPercentiles(): Promise<LeaderboardPercentilesResponse> {
    return this.http.get<LeaderboardPercentilesResponse>(
      "/api/leaderboard/percentiles"
    );
  }

  /**
   * Fetch available leaderboard seasons and the currently active season.
   *
   * @returns List of seasons and the current active season
   *
   * @example
   * ```ts
   * const { current, seasons } = await client.leaderboard.getSeasons();
   * console.log(current?.name);
   * ```
   */
  async getSeasons(): Promise<LeaderboardSeasonsResponse> {
    return this.http.get<LeaderboardSeasonsResponse>(
      "/api/leaderboard/seasons"
    );
  }
}
