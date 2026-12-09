/**
 * Preview status badge + whether the buy/schedule actions are available. Pure, so it is unit-tested.
 */
import type { Evaluation } from "./evaluate";

export type PreviewTone = "loading" | "good" | "bad" | "neutral";

export interface PreviewStatus {
  badge: string;
  tone: PreviewTone;
  /** Extra line under the badge (e.g. why there is nothing to buy). */
  detail: string | null;
  /** Non-null when "Buy now", "Schedule recurring buys" and mainnet execution must be disabled. */
  actionsDisabledReason: string | null;
}

export function previewStatus(e: Pick<Evaluation, "canExecute" | "blockingReasons" | "nothingToBuy">, loading: boolean, replay: boolean): PreviewStatus {
  if (e.nothingToBuy) {
    return { badge: "Nothing to buy", tone: "neutral", detail: e.nothingToBuy, actionsDisabledReason: e.nothingToBuy };
  }
  if (loading) return { badge: "Checking…", tone: "loading", detail: null, actionsDisabledReason: null };
  if (e.canExecute) {
    return {
      badge: replay ? "All checks passed at capture time (replay)" : "All checks pass — executable now",
      tone: "good",
      detail: null,
      actionsDisabledReason: null,
    };
  }
  const n = e.blockingReasons.length;
  // Never "Blocked by 0 checks": a non-executable basket without a failing check is still waiting on one.
  return { badge: n > 0 ? `Blocked by ${n} check${n === 1 ? "" : "s"}` : "Not executable yet", tone: "bad", detail: null, actionsDisabledReason: null };
}
