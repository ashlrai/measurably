import { Globe as Chrome, Lock, BarChart3 } from "lucide-react";
import Link from "next/link";

type Variant = "no-data" | "no-extension" | "feature-locked";

const configs: Record<Variant, { icon: typeof Chrome; title: string; description: string; cta?: { label: string; href: string } }> = {
  "no-data": {
    icon: BarChart3,
    title: "No data yet",
    description: "Start using AI tools with the Measurably extension to see your metrics here.",
    cta: { label: "Get the Extension", href: "https://chromewebstore.google.com/detail/measurably/egbmhgahgpdkbdmopfepnepjilifidhg" },
  },
  "no-extension": {
    icon: Chrome,
    title: "Extension not connected",
    description: "Install the Measurably Chrome extension to start tracking your AI effectiveness.",
    cta: { label: "Install Extension", href: "https://chromewebstore.google.com/detail/measurably/egbmhgahgpdkbdmopfepnepjilifidhg" },
  },
  "feature-locked": {
    icon: Lock,
    title: "Feature locked",
    description: "Upgrade to Pro to unlock this feature.",
    cta: { label: "Upgrade to Pro", href: "/dashboard/settings?upgrade=pro" },
  },
};

export function EmptyState({ variant = "no-data", title, description }: { variant?: Variant; title?: string; description?: string }) {
  const config = configs[variant];
  const Icon = config.icon;
  const displayTitle = title ?? config.title;
  const displayDesc = description ?? config.description;

  return (
    <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
      <div className="h-14 w-14 rounded-2xl bg-[var(--secondary)] flex items-center justify-center mb-4">
        <Icon className="h-7 w-7 text-[var(--muted-foreground)]" />
      </div>
      <h3 className="text-lg font-semibold text-[var(--foreground)] mb-2">{displayTitle}</h3>
      <p className="text-sm text-[var(--muted-foreground)] max-w-sm mb-6">{displayDesc}</p>
      {config.cta && (
        <Link
          href={config.cta.href}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:bg-[var(--primary-dark)] transition-colors"
        >
          {config.cta.label}
        </Link>
      )}
    </div>
  );
}
