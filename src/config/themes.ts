import type { Address } from "viem";
import { tokenByTicker } from "./tokens";

/**
 * Basket themes are DESCRIPTIVE GROUPINGS of tokenized stocks, not recommendations.
 * No theme implies expected performance.
 */
export type Weighting = "equal" | "capped-equal";

export interface BasketTheme {
  id: string;
  name: string;
  description: string;
  tokenAddresses: Address[];
  weighting: Weighting;
}

const addrs = (...tickers: string[]) => tickers.map((t) => tokenByTicker(t).address);

export const THEMES: BasketTheme[] = [
  {
    id: "ai-compute",
    name: "AI Compute",
    description: "Companies whose businesses include chips, cloud or storage used for AI workloads.",
    tokenAddresses: addrs("NVDA", "MSFT", "GOOGL", "META", "SNDK"),
    weighting: "capped-equal",
  },
  {
    id: "big-tech",
    name: "Big Tech",
    description: "Five large-cap US technology and consumer-platform companies.",
    tokenAddresses: addrs("AAPL", "MSFT", "GOOGL", "AMZN", "META"),
    weighting: "capped-equal",
  },
  {
    id: "frontier",
    name: "Frontier",
    description: "Companies working on electric vehicles, spaceflight and accelerated computing.",
    tokenAddresses: addrs("TSLA", "SPCX", "NVDA"),
    weighting: "capped-equal",
  },
  {
    id: "btc-treasury-tech",
    name: "BTC Treasury + Tech",
    description: "A company holding bitcoin on its balance sheet, grouped with two tech companies.",
    tokenAddresses: addrs("MSTR", "NVDA", "MSFT"),
    weighting: "capped-equal",
  },
];

export function themeById(id: string): BasketTheme | undefined {
  return THEMES.find((t) => t.id === id);
}
