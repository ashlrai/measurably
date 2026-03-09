"use client";

import { useRef, useEffect, useState } from "react";
import { motion, useScroll, useTransform } from "motion/react";
import { TypingPhase } from "@/components/workflow/typing-phase";
import { ScoringPhase } from "@/components/workflow/scoring-phase";
import { ImprovementPhase } from "@/components/workflow/improvement-phase";
import { Brain } from "lucide-react";

const PHASE_LABELS = [
  { num: "01", title: "Type a Prompt", color: "#0d9488" },
  { num: "02", title: "Get Scored Instantly", color: "#06b6d4" },
  { num: "03", title: "See Improvement", color: "#10b981" },
];

export function WorkflowAnimation() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start start", "end end"],
  });

  // Split scroll into 3 phases
  const phase1Progress = useTransform(scrollYProgress, [0, 0.33], [0, 1]);
  const phase2Progress = useTransform(scrollYProgress, [0.33, 0.66], [0, 1]);
  const phase3Progress = useTransform(scrollYProgress, [0.66, 1], [0, 1]);

  // Phase visibility — show the active phase, fade out previous
  const phase1Opacity = useTransform(scrollYProgress, [0, 0.28, 0.33], [1, 1, 0]);
  const phase2Opacity = useTransform(scrollYProgress, [0.3, 0.35, 0.61, 0.66], [0, 1, 1, 0]);
  const phase3Opacity = useTransform(scrollYProgress, [0.63, 0.68, 1], [0, 1, 1]);

  // Step indicator highlight
  const activePhase = useTransform(scrollYProgress, (v) =>
    v < 0.33 ? 0 : v < 0.66 ? 1 : 2
  );

  if (prefersReducedMotion) {
    return <StaticFallback />;
  }

  return (
    <section id="how-it-works" ref={containerRef} className="relative" style={{ height: "300vh" }}>
      {/* Sticky viewport */}
      <div className="sticky top-0 h-screen flex flex-col items-center justify-center overflow-hidden">
        {/* Section header */}
        <div className="text-center mb-8 px-5">
          <div
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] uppercase tracking-[0.2em] text-[var(--primary)] mb-4"
            style={{
              fontFamily: "var(--font-mono), monospace",
              background: "rgba(13,148,136,0.06)",
              border: "1px solid rgba(13,148,136,0.1)",
            }}
          >
            <Brain className="w-3 h-3" />
            How It Works
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Three steps to measurable AI fluency
          </h2>
        </div>

        {/* Phase indicator dots */}
        <div className="flex items-center gap-6 mb-10">
          {PHASE_LABELS.map((p, i) => (
            <motion.div
              key={p.num}
              className="flex items-center gap-2"
              style={{
                opacity: useTransform(activePhase, (a) => (a === i ? 1 : 0.35)),
              }}
            >
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white"
                style={{
                  fontFamily: "var(--font-mono), monospace",
                  background: `linear-gradient(135deg, ${p.color}, ${p.color}cc)`,
                }}
              >
                {p.num}
              </div>
              <span className="text-sm font-medium hidden sm:inline">{p.title}</span>
            </motion.div>
          ))}
        </div>

        {/* Phase content (stacked, opacity-controlled) */}
        <div className="relative w-full max-w-4xl mx-auto px-5" style={{ minHeight: 340 }}>
          <motion.div className="absolute inset-0 flex items-center justify-center px-5" style={{ opacity: phase1Opacity }}>
            <TypingPhase progress={phase1Progress} />
          </motion.div>
          <motion.div className="absolute inset-0 flex items-center justify-center px-5" style={{ opacity: phase2Opacity }}>
            <ScoringPhase progress={phase2Progress} />
          </motion.div>
          <motion.div className="absolute inset-0 flex items-center justify-center px-5" style={{ opacity: phase3Opacity }}>
            <ImprovementPhase progress={phase3Progress} />
          </motion.div>
        </div>
      </div>
    </section>
  );
}

/** Static fallback for users who prefer reduced motion */
function StaticFallback() {
  const steps = [
    {
      num: "01",
      title: "Install the extension",
      desc: "One click in the Chrome Web Store. Works silently alongside ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, Copilot, and more.",
      color: "#0d9488",
    },
    {
      num: "02",
      title: "Prompt as usual",
      desc: "Every prompt is scored on-device across 6 research-backed dimensions. Nothing is sent to the cloud — ever.",
      color: "#06b6d4",
    },
    {
      num: "03",
      title: "Get measurably better",
      desc: "Watch your AES climb over weeks. Get personalized coaching tips, weekly digests, and proof of your improvement.",
      color: "#10b981",
    },
  ];

  return (
    <section id="how-it-works" className="py-24 md:py-32">
      <div className="max-w-6xl mx-auto px-5">
        <div className="text-center max-w-2xl mx-auto mb-20">
          <div
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] uppercase tracking-[0.2em] text-[var(--primary)] mb-4"
            style={{
              fontFamily: "var(--font-mono), monospace",
              background: "rgba(13,148,136,0.06)",
              border: "1px solid rgba(13,148,136,0.1)",
            }}
          >
            <Brain className="w-3 h-3" />
            How It Works
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Three steps to measurable AI fluency
          </h2>
        </div>
        <div className="grid md:grid-cols-3 gap-12 max-w-4xl mx-auto">
          {steps.map((s) => (
            <div key={s.num} className="text-center">
              <div
                className="w-14 h-14 rounded-full flex items-center justify-center text-sm font-bold text-white mx-auto mb-5"
                style={{ background: `linear-gradient(135deg, ${s.color}, ${s.color}cc)` }}
              >
                {s.num}
              </div>
              <h3 className="text-lg font-semibold mb-2.5">{s.title}</h3>
              <p className="text-sm text-[var(--muted-foreground)] leading-relaxed max-w-xs mx-auto">{s.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
