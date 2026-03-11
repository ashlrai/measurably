"use client";

import { ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, CheckCircle2, AlertCircle, Info, AlertTriangle } from "lucide-react";
import { ToastContext, useToastState, type ToastType } from "@/hooks/use-toast";

const ICON_MAP: Record<ToastType, typeof CheckCircle2> = {
  success: CheckCircle2,
  error: AlertCircle,
  info: Info,
  warning: AlertTriangle,
};

const COLOR_MAP: Record<ToastType, { bg: string; border: string; icon: string }> = {
  success: {
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/20",
    icon: "text-emerald-400",
  },
  error: {
    bg: "bg-red-500/10",
    border: "border-red-500/20",
    icon: "text-red-400",
  },
  info: {
    bg: "bg-sky-500/10",
    border: "border-sky-500/20",
    icon: "text-sky-400",
  },
  warning: {
    bg: "bg-amber-500/10",
    border: "border-amber-500/20",
    icon: "text-amber-400",
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const state = useToastState();

  return (
    <ToastContext value={state}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        <AnimatePresence mode="popLayout">
          {state.toasts.map((t) => {
            const Icon = ICON_MAP[t.type];
            const colors = COLOR_MAP[t.type];
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: 20, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl border backdrop-blur-xl shadow-lg min-w-[280px] max-w-[380px] ${colors.bg} ${colors.border}`}
                style={{ background: "var(--card)" }}
              >
                <Icon className={`h-5 w-5 mt-0.5 flex-shrink-0 ${colors.icon}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[var(--foreground)]">{t.title}</p>
                  {t.description && (
                    <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{t.description}</p>
                  )}
                </div>
                <button
                  onClick={() => state.dismiss(t.id)}
                  className="flex-shrink-0 p-0.5 rounded-md hover:bg-[var(--secondary)] transition-colors"
                >
                  <X className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext>
  );
}
