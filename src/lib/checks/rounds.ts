/** Pure helpers over Chainlink round history (testable without RPC). */
export interface Round {
  roundId: bigint;
  answer: number;
  /** unix seconds */
  updatedAt: number;
}

/**
 * From rounds (any order), find:
 *  - priorClose: the last value published at or before the prior session close
 *  - sessionPrint: the first value published at/after today's open; if none yet,
 *    the latest value at or before now (the value the session opened against).
 */
export function openGapFromRounds(rounds: Round[], priorCloseAt: Date, sessionOpenAt: Date | null) {
  const sorted = [...rounds].sort((a, b) => a.updatedAt - b.updatedAt);
  const closeSec = priorCloseAt.getTime() / 1000;
  let priorClose: Round | null = null;
  for (const r of sorted) if (r.updatedAt <= closeSec) priorClose = r;
  let sessionPrint: Round | null = null;
  if (sessionOpenAt) {
    const openSec = sessionOpenAt.getTime() / 1000;
    sessionPrint = sorted.find((r) => r.updatedAt >= openSec) ?? null;
  }
  if (!sessionPrint) sessionPrint = sorted[sorted.length - 1] ?? null;
  return {
    priorClose: priorClose?.answer ?? null,
    priorCloseAt: priorClose?.updatedAt ?? null,
    sessionPrint: sessionPrint?.answer ?? null,
    sessionPrintAt: sessionPrint?.updatedAt ?? null,
    /** True when history reached back far enough to include the prior close. */
    complete: priorClose !== null,
  };
}

/** Chainlink proxy round ids: (phaseId << 64) | aggregatorRoundId. */
export function previousRoundId(roundId: bigint): bigint | null {
  const phase = roundId >> 64n;
  const agg = roundId & ((1n << 64n) - 1n);
  if (agg <= 1n) return null;
  return (phase << 64n) | (agg - 1n);
}
