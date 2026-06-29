/**
 * @measurably/sdk — Scoring profiles endpoints.
 *
 * Covers:
 *   GET  /api/scoring/profiles
 *   POST /api/scoring/profiles
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  ScoringProfilesResponse,
  CreateScoringProfileRequest,
  CreateTeamScoringProfileRequest,
  ScoringProfile,
  TeamScoringProfile,
  MeasurablyApiError,
} from "../types.js";

/**
 * Scoring profile endpoints.
 */
export class ProfilesEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * List the authenticated user's personal scoring profiles.
   *
   * @returns Array of personal scoring profiles
   *
   * @example
   * ```ts
   * const { profiles } = await client.profiles.list();
   * profiles.forEach(p => console.log(p.name, p.dimension_weights));
   * ```
   */
  async list(): Promise<ScoringProfilesResponse> {
    return this.http.get<ScoringProfilesResponse>("/api/scoring/profiles");
  }

  /**
   * List scoring profiles for a team.
   *
   * @param teamId - Team UUID
   * @param role - Optional role filter
   * @returns Array of team scoring profiles
   *
   * @example
   * ```ts
   * const { profiles } = await client.profiles.listTeamProfiles("team_abc");
   * ```
   */
  async listTeamProfiles(
    teamId: string,
    role?: string
  ): Promise<ScoringProfilesResponse> {
    if (!teamId?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "team_id is required");
    }
    const params: Record<string, string | number | boolean | undefined> = {
      team_id: teamId,
    };
    if (role) params.role = role;
    return this.http.get<ScoringProfilesResponse>("/api/scoring/profiles", params);
  }

  /**
   * Create or update a personal scoring profile.
   *
   * The server upserts on (user_id, name), so calling this with the same
   * name updates the existing profile.
   *
   * Dimension weights are normalised server-side so they sum to 1.0.
   *
   * @param req - Profile data including name and dimension_weights
   * @returns The created/updated profile
   *
   * @example
   * ```ts
   * const { profile } = await client.profiles.createProfile({
   *   name: "Code-Focused",
   *   dimension_weights: { specificity: 0.4, contextEngineering: 0.3, outputSpecification: 0.3 },
   * });
   * ```
   */
  async createProfile(
    req: CreateScoringProfileRequest
  ): Promise<{ profile: ScoringProfile }> {
    if (!req.name?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "Profile name is required");
    }
    if (!req.dimension_weights || Object.keys(req.dimension_weights).length === 0) {
      throw new MeasurablyApiError(400, "validation_error", "dimension_weights is required");
    }
    return this.http.post<{ profile: ScoringProfile }>(
      "/api/scoring/profiles",
      req
    );
  }

  /**
   * Create or update a team scoring profile.
   *
   * The server upserts on (team_id, role, label).
   *
   * @param req - Team profile data including team_id, role, label, and dimension_weights
   * @returns The created/updated team profile
   *
   * @example
   * ```ts
   * const { profile } = await client.profiles.createTeamProfile({
   *   team_id: "team_abc",
   *   role: "engineer",
   *   label: "Backend Engineer",
   *   dimension_weights: { specificity: 0.5, taskDecomposition: 0.3, outputSpecification: 0.2 },
   * });
   * ```
   */
  async createTeamProfile(
    req: CreateTeamScoringProfileRequest
  ): Promise<{ profile: TeamScoringProfile }> {
    if (!req.team_id?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "team_id is required");
    }
    if (!req.role) {
      throw new MeasurablyApiError(400, "validation_error", "role is required");
    }
    if (!req.label?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "label is required");
    }
    return this.http.post<{ profile: TeamScoringProfile }>(
      "/api/scoring/profiles",
      req
    );
  }
}
