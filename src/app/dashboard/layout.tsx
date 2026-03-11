"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  BarChart3,
  MessageSquare,
  Lightbulb,
  Trophy,
  Medal,
  Target,
  Share2,
  FileDown,
  Settings,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Monitor,
  ChevronsLeft,
  ChevronsRight,
  MessageSquarePlus,
  MoreHorizontal,
  Sparkles,
  BookTemplate,
  Swords,
  Dna,
  Users,
} from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import { useAuth } from "@/components/auth-provider";
import { useTheme } from "@/components/theme-provider";
import { useSubscriptionTier } from "@/hooks/use-subscription-tier";
import { createBrowserClient } from "@/lib/supabase/client";
import { getCurrentAES } from "@/lib/supabase/queries";
import { FeedbackDialog } from "@/components/feedback-dialog";

const navItems = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/dashboard/patterns", label: "Patterns", icon: Dna },
  { href: "/dashboard/sessions", label: "Sessions", icon: MessageSquare },
  { href: "/dashboard/insights", label: "Insights", icon: Lightbulb },
  { href: "/dashboard/improve", label: "Improve", icon: Sparkles },
  { href: "/dashboard/templates", label: "Templates", icon: BookTemplate },
  { href: "/dashboard/achievements", label: "Achievements", icon: Trophy },
  { href: "/dashboard/leaderboard", label: "Leaderboard", icon: Medal },
  { href: "/dashboard/duels", label: "Duels", icon: Swords },
  { href: "/dashboard/team", label: "Team", icon: Users },
  { href: "/dashboard/goals", label: "Goals", icon: Target },
  { href: "/dashboard/share", label: "Share", icon: Share2 },
  { href: "/dashboard/export", label: "Export", icon: FileDown },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

function MeasurablyLogo({ id = "mg-sidebar" }: { id?: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="32" height="32" rx="8" fill={`url(#${id})`} />
      <path
        d="M8 22V14l4-4 4 6 4-8 4 6v8"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)" />
      <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#0d9488" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function NavLink({
  item,
  active,
  collapsed,
  onClick,
}: {
  item: (typeof navItems)[number];
  active: boolean;
  collapsed?: boolean;
  onClick?: () => void;
}) {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      onClick={onClick}
      title={collapsed ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={`group relative flex items-center rounded-lg text-sm font-medium transition-all duration-200 ${
        collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2.5"
      } ${
        active
          ? "bg-[var(--primary)]/10 text-[var(--primary)] nav-active-glow"
          : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)]"
      }`}
    >
      {active && !collapsed && (
        <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-[var(--primary)]" />
      )}
      <Icon className="h-[18px] w-[18px] flex-shrink-0 transition-transform duration-200 group-hover:scale-105" />
      {!collapsed && item.label}
    </Link>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, signOut } = useAuth();
  const { theme, cycleTheme } = useTheme();
  const { tier } = useSubscriptionTier();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [headerAES, setHeaderAES] = useState<number | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // Close More menu on pathname change (e.g. browser back/forward)
  useEffect(() => {
    setMoreMenuOpen(false);
  }, [pathname]);

  // Load collapsed state from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem("measurably-sidebar-collapsed");
      if (saved === "true") setCollapsed(true);
    } catch {}
  }, []);

  // Sync CSS variable for layout
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--sidebar-width",
      collapsed ? "4rem" : "16rem"
    );
  }, [collapsed]);

  useEffect(() => {
    if (!user) return;
    const supabase = createBrowserClient();
    getCurrentAES(supabase, user.id).then(({ pesScore }) => {
      if (pesScore !== null) setHeaderAES(Math.round(pesScore));
    });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const supabase = createBrowserClient();
    (supabase.from('users') as any)
      .select('onboarding_completed')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }: { data: { onboarding_completed: boolean } | null }) => {
        if (data && !data.onboarding_completed) {
          router.replace('/onboarding');
        }
      });
  }, [user, router]);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem("measurably-sidebar-collapsed", String(next));
    } catch {}
  }

  async function handleSignOut() {
    await signOut();
    router.push("/auth/login");
  }

  const userEmail = user?.email ?? "";
  const displayName = user?.user_metadata?.display_name ?? userEmail;
  const initials = displayName
    ? displayName
        .split(" ")
        .map((n: string) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : userEmail.slice(0, 2).toUpperCase();

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--background)] flex items-center justify-center">
        <div className="w-8 h-8 border-3 border-[var(--primary)]/30 border-t-[var(--primary)] rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    router.replace("/auth/login");
    return null;
  }

  function isActive(href: string) {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname.startsWith(href);
  }

  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeLabel = theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System";

  return (
    <div className="min-h-screen bg-[var(--background)] flex">
      {/* Skip to main content */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[var(--primary)] focus:text-white focus:text-sm focus:font-medium"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside
        className={`hidden lg:flex flex-col sidebar-glass fixed inset-y-0 left-0 z-30 transition-all duration-300 ease-out ${
          collapsed ? "w-16" : "w-64"
        }`}
      >
        {/* Brand + collapse toggle */}
        <div className={`flex items-center border-b border-[var(--border)] ${collapsed ? "justify-center px-3 py-5" : "justify-between px-6 py-5"}`}>
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <Link href="/dashboard">
                <MeasurablyLogo id="mg-desktop" />
              </Link>
              <button
                onClick={toggleCollapsed}
                title="Expand sidebar"
                className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] transition-all"
              >
                <ChevronsRight className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <Link href="/dashboard" className="flex items-center gap-2.5">
                <div className="h-8 w-8 flex items-center justify-center">
                  <MeasurablyLogo id="mg-desktop" />
                </div>
                <span className="text-lg font-bold text-[var(--foreground)] tracking-tight font-display">
                  Measurably
                </span>
              </Link>
              <button
                onClick={toggleCollapsed}
                title="Collapse sidebar"
                className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] transition-all"
              >
                <ChevronsLeft className="h-4 w-4" />
              </button>
            </>
          )}
        </div>

        {/* Nav links */}
        <nav className={`flex-1 space-y-1 ${collapsed ? "px-2 py-4" : "px-3 py-4"}`}>
          {navItems.filter((item) => {
            if (item.href === "/dashboard/team" && tier !== "team" && tier !== "enterprise") return false;
            return true;
          }).map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={isActive(item.href)}
              collapsed={collapsed}
            />
          ))}
        </nav>

        {/* Footer: Theme, Feedback, Sign Out */}
        <div className={`${collapsed ? "px-2 pb-4" : "px-3 pb-4"}`}>
          <div className="sidebar-separator mb-3" />

          {/* Theme toggle */}
          <button
            onClick={cycleTheme}
            title={collapsed ? `Theme: ${themeLabel}` : undefined}
            className={`group flex items-center rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] w-full transition-all duration-200 ${
              collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2.5"
            }`}
          >
            <ThemeIcon className="h-[18px] w-[18px] flex-shrink-0 transition-transform duration-200 group-hover:scale-105" />
            {!collapsed && themeLabel}
          </button>

          {/* Feedback button */}
          <button
            onClick={() => setFeedbackOpen(true)}
            title={collapsed ? "Send Feedback" : undefined}
            className={`group flex items-center rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:bg-[var(--primary)]/8 w-full transition-all duration-200 ${
              collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2.5"
            }`}
          >
            <MessageSquarePlus className="h-[18px] w-[18px] flex-shrink-0 transition-transform duration-200 group-hover:scale-105" />
            {!collapsed && "Feedback"}
          </button>

          {/* Sign out */}
          <button
            onClick={handleSignOut}
            title={collapsed ? "Sign Out" : undefined}
            className={`group flex items-center rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--destructive)] hover:bg-red-500/8 w-full transition-all duration-200 ${
              collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2.5"
            }`}
          >
            <LogOut className="h-[18px] w-[18px] flex-shrink-0 transition-transform duration-200 group-hover:scale-105" />
            {!collapsed && "Sign Out"}
          </button>
        </div>
      </aside>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm animate-overlay-in"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative flex flex-col w-72 max-w-[85vw] sidebar-glass z-50 animate-sidebar-in shadow-2xl">
            <div className="flex items-center justify-between px-6 py-5 border-b border-[var(--border)]">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 flex items-center justify-center">
                  <MeasurablyLogo id="mg-mobile" />
                </div>
                <span className="text-lg font-bold text-[var(--foreground)] tracking-tight font-display">
                  Measurably
                </span>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--secondary)] transition-colors"
              >
                <X className="h-5 w-5 text-[var(--muted-foreground)]" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {navItems.filter((item) => {
                if (item.href === "/dashboard/team" && tier !== "team" && tier !== "enterprise") return false;
                return true;
              }).map((item) => (
                <NavLink
                  key={item.href}
                  item={item}
                  active={isActive(item.href)}
                  onClick={() => setSidebarOpen(false)}
                />
              ))}
            </nav>
            <div className="px-3 pb-4">
              <div className="sidebar-separator mb-3" />
              <button
                onClick={cycleTheme}
                className="group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] w-full transition-all duration-200"
              >
                <ThemeIcon className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
                {themeLabel}
              </button>
              <button
                onClick={() => {
                  setSidebarOpen(false);
                  setFeedbackOpen(true);
                }}
                className="group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:bg-[var(--primary)]/8 w-full transition-all duration-200"
              >
                <MessageSquarePlus className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
                Feedback
              </button>
              <button
                onClick={handleSignOut}
                className="group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--destructive)] hover:bg-red-500/8 w-full transition-all duration-200"
              >
                <LogOut className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div
        className="flex-1 flex flex-col min-h-screen transition-all duration-300 ease-out"
        style={{ marginLeft: "var(--sidebar-width, 16rem)" }}
      >
        {/* Top bar */}
        <header className="sticky top-0 z-20 bg-[var(--card)]/80 backdrop-blur-xl header-gradient-border px-4 lg:px-8 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden p-1.5 rounded-lg hover:bg-[var(--secondary)] transition-colors"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="h-5 w-5 text-[var(--foreground)]" />
            </button>
            <h2 className="text-sm font-medium text-[var(--muted-foreground)] hidden sm:block">
              Dashboard
            </h2>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs text-[var(--muted-foreground)] hidden sm:inline">
                Current AES
              </span>
              <div className="aes-badge-pulse rounded-full">
                <ScoreBadge score={headerAES ?? 68} size="md" />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-gradient-to-br from-[var(--primary)] to-[var(--primary-dark)] flex items-center justify-center text-xs font-bold text-white ring-2 ring-[var(--primary)]/20">
                {initials}
              </div>
              <span className="text-sm text-[var(--foreground)] hidden md:inline">
                {userEmail}
              </span>
            </div>
          </div>
        </header>

        {/* Page content */}
        <main id="main-content" key={pathname} className="flex-1 p-4 lg:p-8 animate-page-enter">
          {children}
        </main>
      </div>

      {/* Mobile bottom nav */}
      {(() => {
        const bottomBarItems = [
          navItems[0], // Overview
          navItems[1], // Analytics
          navItems[7], // Achievements
          navItems[8], // Leaderboard
        ];
        const moreMenuItems = [
          navItems[2],  // Patterns
          navItems[3],  // Sessions
          navItems[4],  // Insights
          navItems[5],  // Improve
          navItems[6],  // Templates
          navItems[9],  // Duels
          ...(tier === "team" || tier === "enterprise" ? [navItems[10]] : []), // Team
          navItems[11], // Goals
          navItems[12], // Share
          navItems[13], // Export
          navItems[14], // Settings
        ];
        const moreIsActive = moreMenuItems.some((item) => isActive(item.href));

        return (
          <>
            {/* More menu overlay */}
            {moreMenuOpen && (
              <div className="lg:hidden fixed inset-0 z-40">
                <div
                  className="absolute inset-0 bg-black/40 backdrop-blur-sm"
                  onClick={() => setMoreMenuOpen(false)}
                />
                <div className="absolute bottom-0 left-0 right-0 bg-[var(--card)] border-t border-[var(--border)] rounded-t-2xl shadow-2xl z-50 animate-slide-up pb-[max(5rem,calc(4rem+env(safe-area-inset-bottom)))]">
                  <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border)]">
                    <span className="text-sm font-semibold text-[var(--foreground)]">More</span>
                    <button
                      onClick={() => setMoreMenuOpen(false)}
                      className="p-1.5 rounded-lg hover:bg-[var(--secondary)] transition-colors"
                    >
                      <X className="h-4 w-4 text-[var(--muted-foreground)]" />
                    </button>
                  </div>
                  <nav className="grid grid-cols-3 gap-1 p-3">
                    {moreMenuItems.map((item) => {
                      const Icon = item.icon;
                      const active = isActive(item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMoreMenuOpen(false)}
                          className={`flex flex-col items-center justify-center gap-1.5 py-4 px-2 rounded-xl text-[11px] font-medium transition-all duration-200 ${
                            active
                              ? "text-[var(--primary)] bg-[var(--primary)]/10"
                              : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)]"
                          }`}
                        >
                          <Icon className="h-5 w-5" />
                          {item.label}
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              </div>
            )}

            {/* Bottom tab bar */}
            <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--card)]/95 backdrop-blur-xl border-t border-[var(--border)] flex items-center justify-around px-1 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
              {bottomBarItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`relative flex flex-col items-center justify-center gap-0.5 min-w-[48px] min-h-[48px] rounded-lg text-[10px] font-medium transition-all duration-200 ${
                      active ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"
                    }`}
                  >
                    {active && (
                      <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-5 h-[2px] rounded-full bg-[var(--primary)]" />
                    )}
                    <Icon className="h-5 w-5" />
                    {item.label}
                  </Link>
                );
              })}
              {/* More button */}
              <button
                onClick={() => setMoreMenuOpen((v) => !v)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-w-[48px] min-h-[48px] rounded-lg text-[10px] font-medium transition-all duration-200 ${
                  moreIsActive || moreMenuOpen ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"
                }`}
              >
                {moreIsActive && !moreMenuOpen && (
                  <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-5 h-[2px] rounded-full bg-[var(--primary)]" />
                )}
                <MoreHorizontal className="h-5 w-5" />
                More
              </button>
            </nav>
          </>
        );
      })()}

      {/* Feedback dialog */}
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </div>
  );
}
