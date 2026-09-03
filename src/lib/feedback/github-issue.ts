export type FeedbackType = "bug" | "feature";

export interface FeedbackIssuePayload {
  title: string;
  body: string;
  labels: string[];
}

/**
 * Builds an identity-free issue payload. Feedback issue destinations must stay
 * private because the user-authored description can itself contain sensitive
 * information; reporter contact remains in the private email notification.
 */
export function buildFeedbackIssuePayload(
  type: FeedbackType,
  description: string,
  submittedAt: Date
): FeedbackIssuePayload {
  const titlePrefix = type === "bug" ? "[Bug]" : "[Feature Request]";
  const titleText = Array.from(description).slice(0, 70).join("");
  const titleSuffix = description.length > 70 ? "..." : "";

  return {
    title: `${titlePrefix} ${titleText}${titleSuffix}`,
    body: [
      `**Type:** ${type === "bug" ? "Bug Report" : "Feature Request"}`,
      `**Submitted:** ${submittedAt.toISOString()}`,
      "",
      "---",
      "",
      description,
    ].join("\n"),
    labels:
      type === "bug"
        ? ["bug", "user-reported"]
        : ["enhancement", "user-reported"],
  };
}

export function isValidPrivateFeedbackRepo(value: string | undefined): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value);
}
