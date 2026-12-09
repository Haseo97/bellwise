/**
 * One leg, formatted the same everywhere (landing + Activity execution history, keeper log, receipts):
 *   "NVDA 0.687654 · fill $131.60 · oracle $130.88 (+0.55%)"
 * Every value must come from the recorded event / receipt. A missing field renders as "—"; it is never
 * replaced by another field (e.g. the oracle price is never shown as the fill).
 */
export interface LegFigures {
  ticker: string;
  /** Token units received / credited. */
  units?: number | null;
  /** Execution price per token, USD (quote used for the fill). */
  fill?: number | null;
  /** Chainlink reference per token, USD, at execution time. */
  oracle?: number | null;
}

const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const usd = (v: number | null | undefined) => (ok(v) ? `$${v.toFixed(2)}` : "—");

/** Fill vs oracle in percent, null when either side is missing or the oracle is 0. */
export function fillVsOraclePct(fill?: number | null, oracle?: number | null): number | null {
  return ok(fill) && ok(oracle) && oracle !== 0 ? ((fill - oracle) / oracle) * 100 : null;
}

export function formatLeg(l: LegFigures): string {
  const dev = fillVsOraclePct(l.fill, l.oracle);
  const devTxt = dev === null ? "" : ` (${dev >= 0 ? "+" : "-"}${Math.abs(dev).toFixed(2)}%)`;
  return `${l.ticker} ${ok(l.units) ? l.units.toFixed(6) : "—"} · fill ${usd(l.fill)} · oracle ${usd(l.oracle)}${devTxt}`;
}
