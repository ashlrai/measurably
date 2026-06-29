/**
 * Unit tests for AiEndpoints — validation.
 */

import { describe, it, expect } from "vitest";
import { MeasurablyClient } from "../index.js";
import { MeasurablyApiError } from "../types.js";

describe("AiEndpoints — validation", () => {
  it("rewrite() throws for empty prompt", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.ai.rewrite({ prompt: "" }).catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("getCoachingTip() throws for empty prompt", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.ai.getCoachingTip({ prompt: "" }).catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("submitCoachingFeedback() throws for empty tip_id", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.ai
      .submitCoachingFeedback({ tip_id: "", helpful: true })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("forecastDimension() throws for missing token", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.ai
      .forecastDimension({ token: "", dimension: "specificity" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("forecastDimension() throws for missing dimension", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.ai
      // @ts-expect-error intentional missing dimension
      .forecastDimension({ token: "abc", dimension: undefined })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("coachingCascade() throws for empty prompt", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.ai.coachingCascade("").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("improvePrompt() convenience throws for empty prompt", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.improvePrompt("").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });
});
