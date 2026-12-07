"use client";

import { useMemo } from "react";
import { getExecutionWindow } from "@/lib/market/session";
import { useNow } from "./hooks";

/**
 * Live US market status pill. Labels come from getExecutionWindow (the same helper the preview, the schedule
 * screen and the keeper use): real market hours first, the execution window (with its safety margin) second.
 */
export function MarketPill({ marginMinutes = 5, compact = false }: { marginMinutes?: number; compact?: boolean }) {
  const now = useNow(1000);
  const w = useMemo(() => (now ? getExecutionWindow(now, marginMinutes) : null), [now, marginMinutes]);

  if (!w) {
    return <span className="skeleton inline-block h-9 w-56 rounded-full" aria-label="Loading market status" />;
  }

  const live = w.phase === "open";
  const inSession = w.sessionOpen;
  return (
    <div
      className="relative inline-flex max-w-full items-center gap-2.5 rounded-full border border-line bg-card py-1.5 pr-3.5 pl-2 text-sm"
      role="status"
      title={`${w.headline}. ${w.subline}.`}
    >
      <span className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center">
        {live && <span className="breathe" aria-hidden />}
        <span className={`relative h-2.5 w-2.5 rounded-full ${live ? "bg-good" : inSession ? "bg-accent" : "bg-bad"}`} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium whitespace-nowrap">{w.headline}</span>
        {!compact && <span className="block truncate text-xs whitespace-nowrap text-muted">{w.subline}</span>}
      </span>
    </div>
  );
}
