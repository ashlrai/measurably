import { describe, expect, it } from "vitest";
import { buildFeedbackIssuePayload, isValidPrivateFeedbackRepo } from "../github-issue";

describe("private feedback issue payload", () => {
  it("does not include reporter identity", () => {
    const payload = buildFeedbackIssuePayload(
      "bug",
      "The score card overlaps the prompt editor on a small screen.",
      new Date("2026-09-03T12:00:00.000Z")
    );

    expect(payload.body).not.toMatch(/user:|reporter:|email:/i);
    expect(payload.body).toContain("2026-09-03T12:00:00.000Z");
    expect(payload.labels).toEqual(["bug", "user-reported"]);
  });

  it("accepts only explicit owner/repository destinations", () => {
    expect(isValidPrivateFeedbackRepo("ashlrai/measurably-feedback")).toBe(true);
    expect(isValidPrivateFeedbackRepo("ashlrai")).toBe(false);
    expect(isValidPrivateFeedbackRepo("https://github.com/ashlrai/measurably")).toBe(false);
    expect(isValidPrivateFeedbackRepo(undefined)).toBe(false);
  });
});
