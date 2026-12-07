"use client";

import { useEffect, useRef } from "react";
import { useMotionValue, useSpring as useMotionSpring } from "motion/react";
import { useVisualTheme } from "./MotionProvider";

/**
 * Animated number. Writes textContent directly (no React re-render per frame,
 * no layout thrash). Tabular numerals keep the width stable.
 */
export function NumberTicker({
  value,
  decimals = 2,
  prefix = "",
  suffix = "",
  className = "",
  signed = false,
}: {
  value: number | null | undefined;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  signed?: boolean;
}) {
  const theme = useVisualTheme();
  const ref = useRef<HTMLSpanElement>(null);
  const mv = useMotionValue(value ?? 0);
  const spring = useMotionSpring(mv, { stiffness: theme.spring.stiffness, damping: theme.spring.damping + 8, mass: theme.spring.mass });

  useEffect(() => {
    if (value == null || !Number.isFinite(value)) return;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) spring.jump(value);
    else mv.set(value);
  }, [value, mv, spring]);

  useEffect(() => {
    const fmt = (v: number) => {
      const s = v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
      return `${signed && v > 0 ? "+" : ""}${prefix}${s}${suffix}`;
    };
    if (ref.current) ref.current.textContent = value == null || !Number.isFinite(value) ? "—" : fmt(value);
    return spring.on("change", (v) => {
      if (ref.current && value != null && Number.isFinite(value)) ref.current.textContent = fmt(v);
    });
  }, [spring, decimals, prefix, suffix, signed, value]);

  return <span ref={ref} className={`num ${className}`} />;
}
