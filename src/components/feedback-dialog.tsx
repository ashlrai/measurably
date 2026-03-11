"use client";

import { useState, useEffect, useRef } from "react";
import { Bug, Lightbulb, Loader2, X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface FeedbackDialogProps {
  open: boolean;
  onClose: () => void;
}

export function FeedbackDialog({ open, onClose }: FeedbackDialogProps) {
  const [type, setType] = useState<"bug" | "feature">("bug");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<"success" | "error" | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (open) {
      setType("bug");
      setDescription("");
      setResult(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, submitting, onClose]);

  function handleClose() {
    if (submitting) return;
    onClose();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (description.length < 10 || submitting) return;

    setSubmitting(true);
    setResult(null);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, description }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to submit feedback");
      }

      setResult("success");
      toast({ title: "Thanks for your feedback!", type: "success" });
      setTimeout(() => onClose(), 1500);
    } catch {
      setResult("error");
      toast({ title: "Something went wrong", description: "Please try again.", type: "error" });
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Overlay */}
      <div
        ref={overlayRef}
        className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-fade-in"
        onClick={handleClose}
      />

      {/* Dialog */}
      <div className="relative w-full max-w-md bg-[var(--card)] border border-[var(--border)] rounded-2xl shadow-2xl shadow-black/20 animate-scale-in">
        <div className="flex items-center justify-between px-6 pt-5 pb-3">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            Send Feedback
          </h2>
          <button
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-[var(--secondary)] transition-colors text-[var(--muted-foreground)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 pb-6">
          {/* Type toggle */}
          <div className="flex gap-2 mb-4">
            <button
              type="button"
              onClick={() => setType("bug")}
              className={`flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                type === "bug"
                  ? "bg-[var(--primary)]/10 text-[var(--primary)] border border-[var(--primary)]/20"
                  : "text-[var(--muted-foreground)] border border-[var(--border)] hover:border-[var(--muted-foreground)]/30 hover:bg-[var(--secondary)]"
              }`}
            >
              <Bug className="h-4 w-4" />
              Bug Report
            </button>
            <button
              type="button"
              onClick={() => setType("feature")}
              className={`flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                type === "feature"
                  ? "bg-[var(--primary)]/10 text-[var(--primary)] border border-[var(--primary)]/20"
                  : "text-[var(--muted-foreground)] border border-[var(--border)] hover:border-[var(--muted-foreground)]/30 hover:bg-[var(--secondary)]"
              }`}
            >
              <Lightbulb className="h-4 w-4" />
              Feature Idea
            </button>
          </div>

          {/* Description */}
          <div className="mb-4">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                type === "bug"
                  ? "Describe the bug — what happened and what you expected..."
                  : "Describe the feature you'd like to see..."
              }
              rows={5}
              maxLength={2000}
              className="w-full rounded-xl bg-[var(--secondary)] border border-[var(--border)] px-4 py-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 focus:border-[var(--primary)]/40 resize-none transition-all"
            />
            <p className="text-[11px] mt-1 text-right text-[var(--muted-foreground)] readout">
              {description.length}/2000
            </p>
          </div>

          {/* Result message */}
          {result === "success" && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-sm text-center">
              Thanks for your feedback!
            </div>
          )}
          {result === "error" && (
            <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 text-sm text-center">
              Something went wrong. Please try again.
            </div>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={description.length < 10 || submitting}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[var(--primary)] text-white text-sm font-medium hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting...
              </>
            ) : (
              "Submit Feedback"
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
