import { redirect } from "next/navigation";

export default function LeaderboardRedirect() {
  redirect("/dashboard/community?tab=leaderboard");
}
