/** Default rule and check parameters. All are user- or env-configurable. */
export const DEFAULT_RULES = {
  /** Max weight per stock, percent of the order. */
  maxPerStockPct: 30,
  /** Kept in USDC, percent of the order. */
  cashBufferPct: 10,
  /** Legs below this USD notional are dropped as dust (cash instead). */
  minOrderUsd: 5,
  /** Order amount in USD per run. */
  amountUsd: 500,
} as const;

export const DEFAULT_CHECKS = {
  /** No execution in the first/last N minutes of the regular session. */
  sessionMarginMinutes: 5,
  /**
   * Oracle freshness = per-feed heartbeat (src/config/tokens.ts, 24 h for the Chainlink tokenized-stock feeds)
   * + this grace. Chainlink updates these feeds only on a 0.5% move or the 24 h heartbeat, so a quiet stock can
   * go hours without a new round while the market is open. Rounds must also be from the current session.
   */
  oracleGraceMinutes: 30,
  /** |quote - reference| / reference must be <= this percent. */
  maxGapPct: 1.0,
  /** If |first session print - prior close| / prior close > this, hold the order. */
  openGapPct: 3.0,
  /** Hold time after the open when the open-gap threshold trips. */
  openGapHoldMinutes: 30,
  /** Block when quoted price impact exceeds this percent. */
  maxSlippagePct: 0.5,
  /** Skip a token if a multiplier change takes effect within this many hours. */
  multiplierLookaheadHours: 24,
  /** Stress test: cash buffer must remain >= this percent of basket value after the worst shock. */
  minCashAfterStressPct: 5,
} as const;

export type CheckSettings = { -readonly [K in keyof typeof DEFAULT_CHECKS]: number };
