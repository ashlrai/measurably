import { describe, expect, it } from "vitest";
import {
  DEFAULT_AES_WEIGHTS,
  getDefaultAesWeightPercentage,
} from "../weights";
import { scorePrompt } from "../engine";
import { getDimensionCoachingTips } from "../../coaching/tips";

describe("DEFAULT_AES_WEIGHTS", () => {
  it("publishes the canonical product-defined weighting", () => {
    expect(DEFAULT_AES_WEIGHTS).toEqual({
      specificity: 0.25,
      contextEngineering: 0.2,
      taskDecomposition: 0.15,
      iterationQuality: 0.05,
      tokenEfficiency: 0.15,
      outputSpecification: 0.2,
    });
    expect(
      Object.values(DEFAULT_AES_WEIGHTS).reduce(
        (sum, weight) => sum + weight,
        0,
      ),
    ).toBe(1);
  });

  it("derives display percentages from the scoring values", () => {
    expect(getDefaultAesWeightPercentage("specificity")).toBe(25);
    expect(getDefaultAesWeightPercentage("contextEngineering")).toBe(20);
    expect(getDefaultAesWeightPercentage("taskDecomposition")).toBe(15);
    expect(getDefaultAesWeightPercentage("iterationQuality")).toBe(5);
    expect(getDefaultAesWeightPercentage("tokenEfficiency")).toBe(15);
    expect(getDefaultAesWeightPercentage("outputSpecification")).toBe(20);
  });

  it("uses the canonical weights for user-visible coaching gain estimates", () => {
    const score = scorePrompt("Review this request.");
    score.dimensions.specificity.score = 20;
    score.dimensions.iterationQuality.score = 20;

    expect(
      getDimensionCoachingTips(score, "specificity")[0]?.potentialGain,
    ).toBe(3);
    expect(
      getDimensionCoachingTips(score, "iterationQuality")[0]?.potentialGain,
    ).toBe(1);
  });
});
