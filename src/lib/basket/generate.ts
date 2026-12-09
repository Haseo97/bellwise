/**
 * Pure basket generation: equal weight -> cap (water-filling) -> cash buffer ->
 * round to token units -> drop dust. No I/O, fully unit-tested.
 */

export interface BasketInputToken {
  address: string;
  ticker: string;
  /** Token reference price in USD (= underlying price x multiplier). */
  priceUsd: number;
  /** ERC-20 decimals of the token (8 for Coinbase tokenized stocks). */
  decimals: number;
  /** Current multiplier (shares per token), as a float. Display only. */
  multiplier: number;
  /** If set, the token is excluded from the basket with this reason. */
  excludedReason?: string;
}

export interface BasketRules {
  amountUsd: number;
  maxPerStockPct: number;
  cashBufferPct: number;
  minOrderUsd: number;
}

export interface BasketLeg {
  address: string;
  ticker: string;
  /** Target weight in percent of the order (after cap and cash). */
  targetPct: number;
  /** Weight in basis points, integer (sum of legs + cashBps == 10000). */
  weightBps: number;
  /** USD actually allocated after rounding to token units. */
  usd: number;
  /** Raw token units (10^decimals per token), rounded down. */
  rawUnits: bigint;
  /** Token amount as a decimal number (rawUnits / 10^decimals). */
  tokens: number;
  /** Underlying shares represented (tokens x multiplier). Informational. */
  underlyingShares: number;
  priceUsd: number;
}

export interface BasketNote {
  kind: "cap-remainder" | "dust" | "excluded" | "rounding" | "empty";
  message: string;
}

export interface Basket {
  legs: BasketLeg[];
  /** Cash kept in USDC, USD. Includes buffer + cap remainder + dust + rounding. */
  cashUsd: number;
  cashPct: number;
  cashBps: number;
  investedUsd: number;
  notes: BasketNote[];
  excluded: { address: string; ticker: string; reason: string }[];
}

const EPS = 1e-9;

/**
 * Water-filling cap: distribute `total` percent across n items in proportion to
 * `targets`, with each item capped at `cap`. Returns final weights; anything that
 * cannot be placed under the cap is returned as `remainder`.
 */
export function waterFill(targets: number[], total: number, cap: number): { weights: number[]; remainder: number } {
  const n = targets.length;
  const weights = new Array<number>(n).fill(0);
  if (n === 0 || total <= 0) return { weights, remainder: Math.max(total, 0) };
  const fixed = new Array<boolean>(n).fill(false);
  let left = total;
  for (let iter = 0; iter < n + 1; iter++) {
    const free = targets.map((t, i) => (fixed[i] ? 0 : t));
    const freeSum = free.reduce((a, b) => a + b, 0);
    if (freeSum <= EPS || left <= EPS) break;
    let newlyCapped = false;
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      const w = (left * free[i]) / freeSum;
      if (w > cap + EPS) {
        weights[i] = cap;
        fixed[i] = true;
        newlyCapped = true;
      }
    }
    if (!newlyCapped) {
      for (let i = 0; i < n; i++) if (!fixed[i]) weights[i] = (left * free[i]) / freeSum;
      left = 0;
      break;
    }
    left = total - weights.reduce((a, b, i) => a + (fixed[i] ? b : 0), 0);
    if (fixed.every(Boolean)) break;
  }
  const placed = weights.reduce((a, b) => a + b, 0);
  return { weights, remainder: Math.max(0, total - placed) };
}

function roundDownUnits(usd: number, priceUsd: number, decimals: number): bigint {
  if (priceUsd <= 0 || usd <= 0) return 0n;
  // Work in integer micro-dollars to avoid float drift, then floor to token units.
  const scale = 10n ** BigInt(decimals);
  const usdMicro = BigInt(Math.floor(usd * 1e6));
  const priceMicro = BigInt(Math.round(priceUsd * 1e6));
  if (priceMicro === 0n) return 0n;
  return (usdMicro * scale) / priceMicro;
}

export function generateBasket(tokens: BasketInputToken[], rules: BasketRules): Basket {
  const notes: BasketNote[] = [];
  const excluded = tokens
    .filter((t) => t.excludedReason)
    .map((t) => ({ address: t.address, ticker: t.ticker, reason: t.excludedReason! }));
  for (const e of excluded) notes.push({ kind: "excluded", message: `${e.ticker} excluded: ${e.reason}` });

  const eligible = tokens.filter((t) => !t.excludedReason && t.priceUsd > 0);
  const cashBufferPct = clamp(rules.cashBufferPct, 0, 100);
  const cap = clamp(rules.maxPerStockPct, 0, 100);
  const investablePct = 100 - cashBufferPct;

  if (eligible.length === 0 || rules.amountUsd <= 0) {
    notes.push({ kind: "empty", message: "No eligible tokens: the whole amount stays in cash." });
    return { legs: [], cashUsd: Math.max(rules.amountUsd, 0), cashPct: 100, cashBps: 10000, investedUsd: 0, notes, excluded };
  }

  // Equal-weight targets, then cap with iterative redistribution.
  const { weights, remainder } = waterFill(eligible.map(() => 1), investablePct, cap);
  if (remainder > 0.005) {
    notes.push({
      kind: "cap-remainder",
      message: `A ${fmtPct(cap)} cap across ${eligible.length} stocks can place at most ${fmtPct(cap * eligible.length)}; the remaining ${fmtPct(remainder)} goes to cash.`,
    });
  }

  // Integer basis points (floor) so the onchain sum check is exact.
  const bps = weights.map((w) => Math.floor(w * 100 + EPS));

  const legs: BasketLeg[] = [];
  let dustUsd = 0;
  let roundingUsd = 0;
  eligible.forEach((t, i) => {
    const legUsdTarget = (rules.amountUsd * bps[i]) / 10000;
    if (legUsdTarget < rules.minOrderUsd) {
      if (legUsdTarget > 0) {
        dustUsd += legUsdTarget;
        notes.push({ kind: "dust", message: `${t.ticker}: $${legUsdTarget.toFixed(2)} is below the $${rules.minOrderUsd} minimum order, kept in cash.` });
      }
      return;
    }
    const rawUnits = roundDownUnits(legUsdTarget, t.priceUsd, t.decimals);
    const tokensAmt = Number(rawUnits) / 10 ** t.decimals;
    const usd = round2(tokensAmt * t.priceUsd);
    roundingUsd += Math.max(0, legUsdTarget - usd);
    legs.push({
      address: t.address,
      ticker: t.ticker,
      targetPct: bps[i] / 100,
      weightBps: bps[i],
      usd,
      rawUnits,
      tokens: tokensAmt,
      underlyingShares: tokensAmt * t.multiplier,
      priceUsd: t.priceUsd,
    });
  });

  if (roundingUsd >= 0.01) {
    notes.push({ kind: "rounding", message: `$${roundingUsd.toFixed(2)} left over from rounding to token units, kept in cash.` });
  }

  const investedUsd = round2(legs.reduce((a, l) => a + l.usd, 0));
  const cashUsd = round2(rules.amountUsd - investedUsd);
  const legBps = legs.reduce((a, l) => a + l.weightBps, 0);
  void dustUsd;
  return {
    legs,
    cashUsd,
    cashPct: rules.amountUsd > 0 ? (cashUsd / rules.amountUsd) * 100 : 100,
    cashBps: 10000 - legBps,
    investedUsd,
    notes,
    excluded,
  };
}

function clamp(x: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
}
function round2(x: number) {
  return Math.round(x * 100) / 100;
}
function fmtPct(x: number) {
  return `${Math.round(x * 100) / 100}%`;
}

/** Reason code logged when a run is skipped because nothing can be bought (frontend/keeper only). */
export const NOTHING_TO_BUY = "NothingToBuy";

/**
 * Null when the basket buys something. Otherwise the user-facing reason why every dollar stays in cash
 * (all legs below the minimum order, or no eligible leg at all).
 */
export function nothingToBuyReason(basket: Pick<Basket, "investedUsd" | "notes">, minOrderUsd: number): string | null {
  if (basket.investedUsd > 0) return null;
  if (basket.notes.some((n) => n.kind === "dust")) {
    return `All legs are below the $${minOrderUsd} minimum order. Lower the minimum order or raise the amount.`;
  }
  return "No leg can be bought with these rules; the whole amount stays in cash.";
}
