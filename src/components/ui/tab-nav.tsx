"use client";

import { useCallback } from "react";
import { motion, useReducedMotion } from "motion/react";

export interface Tab {
  key: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
}

interface TabNavProps {
  tabs: Tab[];
  activeTab: string;
  onChange: (key: string) => void;
  className?: string;
}

export function TabNav({ tabs, activeTab, onChange, className = "" }: TabNavProps) {
  const reducedMotion = useReducedMotion();

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent, index: number) => {
      let nextIndex = index;
      if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      else return;
      e.preventDefault();
      onChange(tabs[nextIndex].key);
    },
    [tabs, onChange]
  );

  return (
    <div
      role="tablist"
      className={`flex items-center gap-1 p-1 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)]/50 overflow-x-auto scrollbar-hide ${className}`}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.key === activeTab;
        const Icon = tab.icon;

        return (
          <button
            key={tab.key}
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onKeyDown={(e) => handleKeyDown(e, index)}
            onClick={() => onChange(tab.key)}
            className={`relative flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors duration-200 whitespace-nowrap flex-shrink-0 ${
              isActive
                ? "text-[var(--foreground)]"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            }`}
          >
            {isActive && (
              <motion.div
                layoutId="tab-indicator"
                className="absolute inset-0 rounded-lg bg-[var(--card)] shadow-sm ring-1 ring-[var(--border)]/50"
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 400, damping: 30 }
                }
              />
            )}
            <span className="relative z-10 flex items-center gap-2">
              {Icon && (
                <Icon
                  className={`h-4 w-4 transition-colors duration-200 ${
                    isActive ? "text-[var(--primary)]" : ""
                  }`}
                />
              )}
              {tab.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
