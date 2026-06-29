/**
 * Unit tests for ProfilesEndpoints — validation.
 */

import { describe, it, expect } from "vitest";
import { MeasurablyClient } from "../index.js";
import { MeasurablyApiError } from "../types.js";

describe("ProfilesEndpoints — validation", () => {
  it("listTeamProfiles() throws for empty team_id", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.profiles.listTeamProfiles("").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("createProfile() throws for empty name", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.profiles
      .createProfile({ name: "", dimension_weights: { specificity: 1 } })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("createProfile() throws for empty dimension_weights", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.profiles
      .createProfile({ name: "Test", dimension_weights: {} })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("createTeamProfile() throws for missing team_id", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.profiles
      .createTeamProfile({
        team_id: "",
        role: "engineer",
        label: "Backend",
        dimension_weights: { specificity: 1 },
      })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("createTeamProfile() throws for missing label", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.profiles
      .createTeamProfile({
        team_id: "team-1",
        role: "engineer",
        label: "",
        dimension_weights: { specificity: 1 },
      })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });
});
