/**
 * Keeper log rows: consecutive ExecutionSkipped events of the same schedule collapse into one row
 * ("Skipped x48 · first -> last"). Events must be sorted newest first; other events stay one row each.
 */
export interface LogEventLike {
  name: string;
  id?: string;
  at: number;
}

export interface LogRow<E extends LogEventLike> {
  /** Newest event of the row (its reason/detail/tx are shown). */
  event: E;
  count: number;
  /** Oldest event time in the row (equals event.at when count = 1). */
  firstAt: number;
}

export function groupLogRows<E extends LogEventLike>(events: E[]): LogRow<E>[] {
  const rows: LogRow<E>[] = [];
  for (const e of events) {
    if (e.name === "LegFilled") continue;
    const last = rows[rows.length - 1];
    if (last && e.name === "ExecutionSkipped" && last.event.name === "ExecutionSkipped" && last.event.id === e.id) {
      last.count += 1;
      last.firstAt = e.at;
      continue;
    }
    rows.push({ event: e, count: 1, firstAt: e.at });
  }
  return rows;
}

/**
 * A skip reason as stored onchain, made safe to show later: drops the "Off-chain check:" prefix and the countdown
 * ("· in 4h 47m") that was only true at report time.
 */
export function historicalDetail(detail: string): string {
  return detail
    .replace(/^Off-chain check: /, "")
    .replace(/\s*·\s*in (\d+h)?\s*(\d+m)?(?=[.\s]|$)/g, "")
    .trim();
}

/** Rows shown before "Show all". */
export const LOG_ROWS_COLLAPSED = 10;
