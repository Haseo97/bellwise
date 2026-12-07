"use client";

import { m } from "motion/react";

/** Ticker as a styled text monogram. No company logos (nominative use only). */
export function Monogram({ ticker, size = "md", layoutId }: { ticker: string; size?: "sm" | "md" | "lg"; layoutId?: string }) {
  const dims = size === "sm" ? "h-7 min-w-7 text-[10px]" : size === "lg" ? "h-12 min-w-12 text-sm" : "h-9 min-w-9 text-[11px]";
  return (
    <m.span
      layoutId={layoutId}
      className={`num inline-flex items-center justify-center rounded-[var(--radius)] border border-line bg-bg-2 px-1.5 font-medium tracking-tight text-fg ${dims}`}
      aria-label={`${ticker} (ticker)`}
    >
      {ticker}
    </m.span>
  );
}
