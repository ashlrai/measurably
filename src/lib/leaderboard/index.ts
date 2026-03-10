export { generateHandle } from "./handle-generator";

/**
 * Compute a weighted leaderboard score.
 * Rewards both quality (avg AES) and volume (prompt count).
 * log2 scaling prevents pure volume from dominating.
 */
export function computeWeightedScore(avgAes: number, promptCount: number): number {
  return avgAes * Math.log2(promptCount + 1);
}
