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
} from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import NotificationsDropdown from "@/components/notifications";
import { mockNotifications } from "@/lib/mock-data";
import { useAuth } from "@/components/auth-provider";
import { useTheme } from "@/components/theme-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { getCurrentAES } from "@/lib/supabase/queries";

const navItems = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/dashboard/sessions", label: "Sessions", icon: MessageSquare },
  { href: "/dashboard/insights", label: "Insights", icon: Lightbulb },
  { href: "/dashboard/achievements", label: "Achievements", icon: Trophy },
  { href: "/dashboard/leaderboard", label: "Leaderboard", icon: Medal },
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
  onClick,
}: {
  item: (typeof navItems)[number];
  active: boolean;
  onClick?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onClick}
      className={`group relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 ${
        active
          ? "bg-[var(--primary)]/10 text-[var(--primary)] nav-active-glow"
          : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)]"
      }`}
    >
      {active && (
        <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-[var(--primary)]" />
      )}
      <Icon className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
      {item.label}
    </Link>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, signOut } = useAuth();
  const { theme, cycleTheme } = useTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [headerAES, setHeaderAES] = useState<number | null>(null);

  useEffect(() => {
    if (!user) return;
    const supabase = createBrowserClient();
    getCurrentAES(supabase, user.id).then(({ pesScore }) => {
      if (pesScore !== null) setHeaderAES(Math.round(pesScore));
    });
  }, [user]);

  async function handleSignOut() {
    await signOut();
    router.push("/auth/login");
  }

  // Derive display values from auth user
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

  function isActive(href: string) {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname.startsWith(href);
  }

  return (
    <div className="min-h-screen bg-[var(--background)] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex flex-col w-64 sidebar-glass fixed inset-y-0 left-0 z-30">
        {/* Brand */}
        <div className="flex items-center gap-2.5 px-6 py-5 border-b border-[var(--border)]">
          <div className="h-8 w-8 flex items-center justify-center">
            <MeasurablyLogo id="mg-desktop" />
          </div>
          <span className="text-lg font-bold text-[var(--foreground)] tracking-tight">
            Measurably
          </span>
        </div>

        {/* Nav links */}
        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => (
            <NavLink key={item.href} item={item} active={isActive(item.href)} />
          ))}
        </nav>

        {/* Separator + Theme Toggle + Logout */}
        <div className="px-3 pb-4">
          <div className="sidebar-separator mb-3" />
          <button
            onClick={cycleTheme}
            className="group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] w-full transition-all duration-200"
            title={`Theme: ${theme}`}
          >
            {theme === "light" ? (
              <Sun className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
            ) : theme === "dark" ? (
              <Moon className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
            ) : (
              <Monitor className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
            )}
            {theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System"}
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
                <span className="text-lg font-bold text-[var(--foreground)] tracking-tight">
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
              {navItems.map((item) => (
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
                title={`Theme: ${theme}`}
              >
                {theme === "light" ? (
                  <Sun className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
                ) : theme === "dark" ? (
                  <Moon className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
                ) : (
                  <Monitor className="h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105" />
                )}
                {theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System"}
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
      <div className="flex-1 lg:ml-64 flex flex-col min-h-screen">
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
            {/* AES Score badge — live from DB or demo fallback */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-[var(--muted-foreground)] hidden sm:inline">
                Current AES
              </span>
              <div className="aes-badge-pulse rounded-full">
                <ScoreBadge score={headerAES ?? 68} size="md" />
              </div>
            </div>

            {/* Notification dropdown */}
            <NotificationsDropdown notifications={mockNotifications} />

            {/* Avatar */}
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

        {/* Page content with entrance animation */}
        <main key={pathname} className="flex-1 p-4 lg:p-8 animate-page-enter">
          {children}
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--card)]/95 backdrop-blur-xl border-t border-[var(--border)] flex items-center justify-around px-1 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
        {[
          navItems[0], // Overview
          navItems[1], // Analytics
          navItems[2], // Sessions
          navItems[3], // Insights
          navItems[9], // Settings
        ].map((item) => {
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
      </nav>
    </div>
  );
}
