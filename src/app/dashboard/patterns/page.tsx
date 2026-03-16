import { UpgradeGate } from "@/components/upgrade-gate";
import { FadeIn } from "@/components/ui/fade-in";
import { PatternsContent } from "../analytics/patterns-content";

export default function PatternsPage() {
  return (
    <UpgradeGate feature="analytics" featureLabel="Prompt Patterns">
      <div className="space-y-8 pb-20 lg:pb-0">
        <FadeIn>
          <h1 className="text-2xl font-bold text-[var(--foreground)] tracking-tight">
            Patterns
          </h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            How your prompting habits affect your scores
          </p>
        </FadeIn>
        <PatternsContent />
      </div>
    </UpgradeGate>
  );
}
