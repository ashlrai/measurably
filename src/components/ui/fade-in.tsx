"use client";

import { motion, useReducedMotion } from "motion/react";

type FadeInProps = {
  /** Stagger delay index (multiplied by 0.08s) */
  delay?: number;
  /** Override duration in seconds (default 0.45) */
  duration?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
};

export function FadeIn({ delay = 0, duration = 0.45, className, style, children }: FadeInProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return <div className={className} style={style}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      style={style}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration, delay: delay * 0.08, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
