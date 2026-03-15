"use client";

import { useState, useRef, useEffect } from "react";
import {
  Bell,
  Trophy,
  Target,
  Flame,
  BookOpen,
  Lightbulb,
  CheckCircle2,
  Check,
  X,
} from "lucide-react";
import type { MockNotification } from "@/lib/mock-data";

const typeConfig: Record<
  MockNotification["type"],
  { icon: typeof Trophy; color: string; bgColor: string }
> = {
  achievement_unlocked: {
    icon: Trophy,
    color: "text-amber-400",
    bgColor: "bg-amber-400/10",
  },
  score_milestone: {
    icon: Target,
    color: "text-teal-400",
    bgColor: "bg-teal-400/10",
  },
  streak_update: {
    icon: Flame,
    color: "text-orange-400",
    bgColor: "bg-orange-400/10",
  },
  weekly_digest: {
    icon: BookOpen,
    color: "text-emerald-400",
    bgColor: "bg-emerald-400/10",
  },
  coaching_tip: {
    icon: Lightbulb,
    color: "text-cyan-400",
    bgColor: "bg-cyan-400/10",
  },
  goal_completed: {
    icon: CheckCircle2,
    color: "text-green-400",
    bgColor: "bg-green-400/10",
  },
};

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay === 1) return "Yesterday";
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function NotificationsDropdown({
  notifications: initialNotifications,
}: {
  notifications: MockNotification[];
}) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] =
    useState<MockNotification[]>(initialNotifications);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      return () =>
        document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  // Close on Escape
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    if (open) {
      document.addEventListener("keydown", handleKey);
      return () => document.removeEventListener("keydown", handleKey);
    }
  }, [open]);

  function markAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }

  function markOneRead(id: string) {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  }

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell trigger */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 rounded-lg hover:bg-[var(--secondary)] transition-colors group"
        aria-label="Notifications"
      >
        <Bell className="h-[18px] w-[18px] text-[var(--muted-foreground)] transition-transform duration-200 group-hover:scale-110" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 notification-badge bg-[var(--primary)] text-white shadow-lg shadow-[var(--primary)]/30">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {open && (
        <div className="absolute right-0 top-full mt-2 w-[380px] max-h-[480px] rounded-xl glass-card shadow-2xl shadow-black/40 overflow-hidden animate-fade-in z-50 flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              Notifications
            </h3>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  onClick={markAllRead}
                  className="flex items-center gap-1 text-[11px] font-medium text-[var(--primary)] hover:text-[var(--primary-light)] transition-colors"
                >
                  <Check className="h-3 w-3" />
                  Mark all read
                </button>
              )}
              <button
                onClick={() => setOpen(false)}
                className="p-1 rounded-md hover:bg-[var(--secondary)] transition-colors"
              >
                <X className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
              </button>
            </div>
          </div>

          {/* Notification list */}
          <div className="flex-1 overflow-y-auto overscroll-contain">
            {notifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4">
                <div className="w-12 h-12 rounded-full bg-[var(--secondary)] flex items-center justify-center mb-3">
                  <Bell className="h-5 w-5 text-[var(--muted-foreground)]" />
                </div>
                <p className="text-sm font-medium text-[var(--foreground)]">
                  All caught up
                </p>
                <p className="text-xs text-[var(--muted-foreground)] mt-1">
                  No notifications yet
                </p>
              </div>
            ) : (
              <div className="py-1">
                {notifications.map((notification) => {
                  const config = typeConfig[notification.type];
                  const Icon = config.icon;
                  return (
                    <button
                      key={notification.id}
                      onClick={() => markOneRead(notification.id)}
                      className={`w-full text-left flex items-start gap-3 px-4 py-3 transition-colors duration-150 hover:bg-[var(--secondary)]/40 ${
                        !notification.read
                          ? "bg-[var(--primary)]/[0.03]"
                          : ""
                      }`}
                    >
                      {/* Icon */}
                      <div
                        className={`shrink-0 mt-0.5 w-8 h-8 rounded-lg ${config.bgColor} flex items-center justify-center`}
                      >
                        <Icon className={`h-4 w-4 ${config.color}`} />
                      </div>

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className={`text-[13px] leading-snug ${
                              !notification.read
                                ? "font-semibold text-[var(--foreground)]"
                                : "font-medium text-[var(--foreground)]/80"
                            }`}
                          >
                            {notification.title}
                          </p>
                          {!notification.read && (
                            <span className="shrink-0 mt-1.5 w-2 h-2 rounded-full bg-[var(--primary)] shadow-sm shadow-[var(--primary)]/40" />
                          )}
                        </div>
                        <p className="text-[12px] text-[var(--muted-foreground)] leading-relaxed mt-0.5 line-clamp-2">
                          {notification.message}
                        </p>
                        <p className="text-[11px] text-[var(--muted-foreground)]/60 mt-1">
                          {formatTimestamp(notification.timestamp)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer */}
          {notifications.length > 0 && (
            <div className="border-t border-[var(--border)] px-4 py-2.5">
              <p className="text-[11px] text-center text-[var(--muted-foreground)]">
                {unreadCount > 0
                  ? `${unreadCount} unread notification${unreadCount !== 1 ? "s" : ""}`
                  : "All notifications read"}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
