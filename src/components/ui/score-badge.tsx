/**
 * AES Score Badge — color-coded score indicator
 * 0-30: red, 31-50: orange, 51-70: yellow, 71-85: green, 86-100: emerald
 */

type ScoreBadgeProps = {
  score: number;
  size?: "sm" | "md" | "lg";
};

function getScoreColor(score: number): { bg: string; text: string; ring: string } {
  if (score <= 30) return { bg: "bg-red-500/15", text: "text-red-400", ring: "ring-red-500/30" };
  if (score <= 50) return { bg: "bg-orange-500/15", text: "text-orange-400", ring: "ring-orange-500/30" };
  if (score <= 70) return { bg: "bg-yellow-500/15", text: "text-yellow-400", ring: "ring-yellow-500/30" };
  if (score <= 85) return { bg: "bg-green-500/15", text: "text-green-400", ring: "ring-green-500/30" };
  return { bg: "bg-emerald-500/15", text: "text-emerald-400", ring: "ring-emerald-500/30" };
}

const sizeClasses = {
  sm: "text-xs px-2 py-0.5 font-medium",
  md: "text-sm px-2.5 py-1 font-semibold",
  lg: "text-lg px-3 py-1.5 font-bold",
};

export default function ScoreBadge({ score, size = "md" }: ScoreBadgeProps) {
  const colors = getScoreColor(score);
  return (
    <span
      className={`inline-flex items-center rounded-full ring-1 ${colors.bg} ${colors.text} ${colors.ring} ${sizeClasses[size]}`}
    >
      {score}
    </span>
  );
}
