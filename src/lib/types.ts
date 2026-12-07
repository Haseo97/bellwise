/** Shared data shapes between the server snapshot API, the keeper and the UI. */

export interface QuoteInfo {
  source: "aerodrome-metaquoter" | "dexscreener" | "none";
  pool?: string;
  /** Effective USD price per token for the quoted notional. */
  priceUsd: number | null;
  /** Price per token for a tiny ($1) trade, the "spot" reference for impact. */
  spotUsd: number | null;
  /** Price impact percent for the quoted notional vs spot. */
  impactPct: number | null;
  /** Notional the quote was taken for. */
  notionalUsd: number;
  liquidityUsd?: number | null;
  /** unix ms */
  at: number;
  note?: string;
}

export interface AnnouncementInfo {
  id: string;
  description: string;
  uri?: string;
  status?: string;
  blockTime?: string;
  active: boolean;
}

export interface TokenSnapshot {
  address: string;
  ticker: string;
  symbol: string;
  name: string;
  decimals: number;
  /** WAD string read onchain via uiMultiplier(). */
  multiplierWad: string;
  multiplier: number;
  /** API-reported multiplier (cross-check). */
  apiMultiplier: number | null;
  pending: { newMultiplier: number; effectiveAt: number } | null;
  /** B20 pausable features that are paused (TRANSFER=0, MINT=1, BURN=2, SEIZE=3). */
  pausedFeatures: number[];
  apiPausedFeatures: string[];
  oracle: {
    feed: string;
    description: string;
    answer: number;
    updatedAt: number;
    roundId: string;
    /** Registry pause flag, when readable. */
    paused: boolean | null;
  } | null;
  nav: { price: number; updatedAt: string | null } | null;
  quote: QuoteInfo | null;
  openGap: {
    priorClose: number | null;
    priorCloseAt: number | null;
    sessionPrint: number | null;
    sessionPrintAt: number | null;
  } | null;
  announcements: AnnouncementInfo[];
  errors: string[];
}

export interface Snapshot {
  /** unix ms */
  at: number;
  chainId: 8453;
  tokens: TokenSnapshot[];
  sources: string[];
}
