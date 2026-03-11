"use client";

import { Suspense, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { TabNav } from "@/components/ui/tab-nav";
import { Trophy, Medal, Swords } from "lucide-react";
import { AchievementsContent } from "./achievements-content";
import { LeaderboardContent } from "./leaderboard-content";
import { DuelsContent } from "./duels-content";
import { Skeleton } from "@/components/ui/skeleton";
import { FadeIn } from "@/components/ui/fade-in";

const TABS = [
  { key: "achievements", label: "Achievements", icon: Trophy },
  { key: "leaderboard", label: "Leaderboard", icon: Medal },
  { key: "duels", label: "Duels", icon: Swords },
];

function CommunityPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const tab = searchParams.get("tab") ?? "achievements";

  const handleTabChange = (key: string) => {
    router.replace(`/dashboard/community?tab=${key}`, { scroll: false });
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      {/* Page header */}
      <FadeIn>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">
          Community
        </h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Achievements, leaderboards, and head-to-head duels
        </p>
      </FadeIn>

      {/* Tab navigation */}
      <TabNav tabs={TABS} activeTab={tab} onChange={handleTabChange} />

      {/* Tab content */}
      {tab === "achievements" && <AchievementsContent />}
      {tab === "leaderboard" && <LeaderboardContent />}
      {tab === "duels" && <DuelsContent />}
    </div>
  );
}

export default function CommunityPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 pb-20 lg:pb-0">
          <div>
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-72 mt-2" />
          </div>
          <Skeleton className="h-10 w-full max-w-md" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
          </div>
        </div>
      }
    >
      <CommunityPageInner />
    </Suspense>
  );
}
