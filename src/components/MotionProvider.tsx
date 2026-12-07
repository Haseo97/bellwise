"use client";

import type { ReactNode } from "react";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { GLASS_DESK, type VisualTheme } from "@/config/visualThemes";

export function useVisualTheme(): VisualTheme {
  return GLASS_DESK;
}

/** Spring transition used for all movement. */
export function useSpring() {
  return { type: "spring" as const, ...GLASS_DESK.spring };
}

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    // reducedMotion="user": transforms are disabled for prefers-reduced-motion, opacity fades remain.
    <MotionConfig reducedMotion="user" transition={{ type: "spring", ...GLASS_DESK.spring }}>
      <LazyMotion features={domMax} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
