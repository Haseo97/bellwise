import type { Address } from "viem";

/**
 * Coinbase-issued tokenized stocks on Base mainnet used by the basket themes.
 *
 * Tokens are identified BY ADDRESS. Symbols/names here are display hints only;
 * the live symbol, name, decimals and multiplier are always re-read from
 * https://api.coinbase.com/v1/tokenized-stocks and from the token itself.
 *
 * Addresses verified on 2026-12-07 against:
 *  - GET https://api.coinbase.com/v1/tokenized-stocks            (token addresses)
 *  - GET https://api.coinbase.com/v1/tokenized-stocks/nav-feeds  (Chainlink NAV feed per token)
 *  - https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks
 *  - onchain: feed.description() == "Coinbase <TICKER>", token.decimals() == 8
 * Re-run `npm run verify:addresses` to check them again.
 */
export interface StockToken {
  address: Address;
  /** Underlying ticker, used only for display (nominative use). */
  ticker: string;
  /** Token symbol as published at verification time (may change onchain). */
  symbol: string;
  /** Issuer company name, nominative use only. */
  company: string;
  /** Chainlink NAV feed proxy on Base mainnet (8 decimals, total-return). */
  navFeed: Address;
  /**
   * Feed heartbeat in seconds. Chainlink tokenized-stock feeds on Base update on a 0.5% deviation or a 24 h
   * heartbeat during market hours and hold the last value off-hours, during corporate actions or when paused.
   * Source: https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks
   */
  heartbeatSec: number;
}

/** Default heartbeat of the Chainlink tokenized-stock NAV feeds on Base. */
export const NAV_FEED_HEARTBEAT_SEC = 86_400;

export const STOCK_TOKENS = [
  { ticker: "NVDA", symbol: "NVDAc", company: "NVIDIA Corporation", address: "0xb20000000000000000000078ee7ce2fE4908108C", navFeed: "0x04689a41629776563E6822F76f2e57D148d28513", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "MSFT", symbol: "MSFTc", company: "Microsoft Corporation", address: "0xB200000000000000000000Ab99cFa739E253872B", navFeed: "0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "GOOGL", symbol: "GOOGLc", company: "Alphabet Inc.", address: "0xb2000000000000000000002D0BA3164cc74f58B7", navFeed: "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "META", symbol: "METAc", company: "Meta Platforms Inc.", address: "0xb2000000000000000000008bC8786B856E61707C", navFeed: "0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "SNDK", symbol: "SNDKc", company: "Sandisk Corporation", address: "0xb200000000000000000000397293Cb8cda9a10c5", navFeed: "0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "AAPL", symbol: "AAPLc", company: "Apple Inc.", address: "0xb200000000000000000000C2e324d24d7eEcd1fb", navFeed: "0x787f13dEa48Db0897CbCDD985de77809D837F988", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "AMZN", symbol: "AMZNc", company: "Amazon.com Inc.", address: "0xb200000000000000000000d9192b6B456483C2E8", navFeed: "0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "TSLA", symbol: "TSLAc", company: "Tesla Inc.", address: "0xb2000000000000000000001e800a7f5189430cD0", navFeed: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "SPCX", symbol: "SPCXc", company: "Space Exploration Technologies Corp.", address: "0xb2000000000000000000007b9fcbd005511aCBd5", navFeed: "0x6A634B235903C4ad6376892180d6fF8612e3Fa68", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
  { ticker: "MSTR", symbol: "MSTRc", company: "Strategy Inc.", address: "0xb2000000000000000000004884b426556b92883d", navFeed: "0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a", heartbeatSec: NAV_FEED_HEARTBEAT_SEC },
] as const satisfies readonly StockToken[];

export type Ticker = (typeof STOCK_TOKENS)[number]["ticker"];

const byAddress = new Map<string, StockToken>(STOCK_TOKENS.map((t) => [t.address.toLowerCase(), t]));
const byTicker = new Map<string, StockToken>(STOCK_TOKENS.map((t) => [t.ticker, t]));

export function tokenByAddress(address: string): StockToken | undefined {
  return byAddress.get(address.toLowerCase());
}

export function tokenByTicker(ticker: string): StockToken {
  const t = byTicker.get(ticker);
  if (!t) throw new Error(`Unknown ticker ${ticker}`);
  return t;
}

/** Base mainnet USDC (Circle), used as the quote asset. */
export const USDC_BASE: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const USDC_DECIMALS = 6;
