import type { LegFigures } from "@/lib/formatLeg";

/** B20 tokenized stocks and USDC on Base: 8 and 6 decimals. */
const TOKEN_DECIMALS = 8;
const USDC_DECIMALS = 6;

/**
 * Figures for a user-signed mainnet leg, from the onchain Transfer amounts only: units = tokens received,
 * fill = USDC actually paid / tokens received. No oracle price was recorded for these legs, so it stays empty.
 */
export function mainnetLegFigures(l: { ticker?: string; received?: string | null; usdcPaid?: string | null }): LegFigures {
  const units = l.received ? Number(l.received) / 10 ** TOKEN_DECIMALS : null;
  const paid = l.usdcPaid ? Number(l.usdcPaid) / 10 ** USDC_DECIMALS : null;
  return { ticker: l.ticker ?? "?", units, fill: units && paid !== null ? paid / units : null, oracle: null };
}
