"use client";

import { AnimatePresence, m } from "motion/react";
import type { CheckStatus } from "@/lib/checks";
import { useSpring } from "./MotionProvider";

/** Check chip that flips from "checking…" to pass/fail. */
export function CheckChip({
  label,
  status,
  reason,
  loading,
  delay = 0,
}: {
  label: string;
  status: CheckStatus;
  reason: string;
  loading?: boolean;
  delay?: number;
}) {
  const spring = useSpring();
  const key = loading ? "loading" : status;
  const tone =
    loading || status === "pending"
      ? "border-line bg-bg-2 text-muted"
      : status === "pass"
        ? "border-transparent bg-good-soft text-good"
        : "border-transparent bg-bad-soft text-bad";
  const icon = loading ? "…" : status === "pass" ? "✓" : status === "fail" ? "✕" : "○";
  return (
    <span className="inline-block [perspective:600px]" title={loading ? "checking…" : reason}>
      <AnimatePresence mode="wait" initial={true}>
        <m.span
          key={key}
          initial={{ rotateX: -90, opacity: 0 }}
          animate={{ rotateX: 0, opacity: 1, transition: { ...spring, delay } }}
          exit={{ rotateX: 90, opacity: 0, transition: { duration: 0.12 } }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${tone}`}
        >
          <span aria-hidden className="num">
            {icon}
          </span>
          <span>{loading ? "checking…" : label}</span>
          <span className="sr-only">{loading ? "checking" : `${status}: ${reason}`}</span>
        </m.span>
      </AnimatePresence>
    </span>
  );
}
