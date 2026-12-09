/**
 * Mainnet basket execution (experimental, OFF by default via NEXT_PUBLIC_MAINNET_EXECUTION).
 * Pure helpers: path gating, amount math and transaction builders. The app never holds keys or funds;
 * every transaction built here is signed by the user in their own wallet.
 *
 * Swap venue: Aerodrome Slipstream (MetaDEX) SwapRouter on Base. Address from the official Aero docs
 * (https://app.aero.xyz/docs/security, "Aero Slipstream > SwapRouter"), source verified on Sourcify
 * (exact match, contract name SwapRouter), and checked onchain: router.factory() == the CL factory that
 * created the tokenized-stock USDC pools (pool.factory() is verified again before every quote).
 */
import { encodeFunctionData, parseAbi, type Address, type Hex } from "viem";
import { USDC_BASE } from "@/config/tokens";

export const MAINNET_CHAIN_ID = 8453;
/** Hard cap per mainnet execution, USD. */
export const MAINNET_MAX_USD = 25;
export const AERO_SWAP_ROUTER: Address = "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418";
/** Live data (snapshot with quotes and oracle reads) must be at most this old to enable the button. */
export const MAINNET_MAX_DATA_AGE_SEC = 90;

export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);
export const swapRouterAbi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; int24 tickSpacing; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
  "function factory() view returns (address)",
]);
export const clPoolAbi = parseAbi([
  "function factory() view returns (address)",
  "function tickSpacing() view returns (int24)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
]);

export function mainnetExecutionEnabled(env: string | undefined = process.env.NEXT_PUBLIC_MAINNET_EXECUTION): boolean {
  return env === "1" || env === "true";
}

// ---------------------------------------------------------------------------- gating

export interface PathInput {
  flagOn: boolean;
  connected: boolean;
  chainId: number | undefined;
  /** Evaluation of the live (not replay) basket. */
  canExecute: boolean;
  blockingReasons: string[];
  /** Set when the basket has no investable legs (Evaluation.nothingToBuy). */
  nothingToBuy?: string | null;
  replay: boolean;
  eligibilityConfirmed: boolean;
  amountUsd: number;
  /** Age of the live snapshot the checks ran on, seconds (null = unknown). */
  dataAgeSec?: number | null;
}

export interface PathState {
  visible: boolean;
  enabled: boolean;
  /** Why the button is disabled, in order. Empty when enabled. */
  reasons: string[];
}

/** Flag off -> hidden. Otherwise visible, and enabled only when every condition holds. */
export function mainnetPathState(i: PathInput): PathState {
  if (!i.flagOn) return { visible: false, enabled: false, reasons: [] };
  const reasons: string[] = [];
  if (i.replay) reasons.push("Replay mode shows stored data; turn it off to execute against live data.");
  if (!i.connected) reasons.push("Connect a wallet.");
  else if (i.chainId !== MAINNET_CHAIN_ID) reasons.push("Switch your wallet to Base mainnet (chain 8453).");
  if (!i.replay && (i.dataAgeSec == null || i.dataAgeSec > MAINNET_MAX_DATA_AGE_SEC)) {
    reasons.push(`Live data is older than ${MAINNET_MAX_DATA_AGE_SEC} s; waiting for a fresh refresh.`);
  }
  if (i.nothingToBuy) reasons.push(`Nothing to buy: ${i.nothingToBuy}`);
  else if (!i.canExecute) reasons.push(...(i.blockingReasons.length ? i.blockingReasons : ["Pre-trade checks have not passed."]));
  if (!(i.amountUsd > 0)) reasons.push("Enter an amount.");
  else if (i.amountUsd > MAINNET_MAX_USD) reasons.push(`Amount is above the $${MAINNET_MAX_USD} cap per mainnet execution.`);
  if (!i.eligibilityConfirmed) reasons.push("Confirm eligibility (not a U.S. person; tokenized stocks available in your jurisdiction).");
  return { visible: true, enabled: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------- amount math

export interface LegInput {
  ticker: string;
  token: Address;
  weightBps: number;
  decimals: number;
  /** uiMultiplier as a number (shares per token). */
  multiplier: number;
  /** Chainlink NAV per token, USD (= underlying price x multiplier). */
  referencePrice: number;
}

export interface LegPlan extends LegInput {
  /** USDC (6 decimals) spent on this leg. */
  amountIn: bigint;
  /** Token units (token decimals) the reference price implies for amountIn. */
  referenceOut: bigint;
  /** Underlying shares the reference-implied token amount represents (tokens x multiplier). */
  referenceShares: number;
}

export interface Plan {
  amountUsd: number;
  legs: LegPlan[];
  /** Exact USDC approval: the sum of the leg amounts (never unlimited). */
  approveAmount: bigint;
  /** USDC left in the wallet as the cash buffer (not swapped). */
  cashUsdc: bigint;
}

const USDC_UNIT = 1_000_000n;

/** Splits `amountUsd` across legs by weight (floor to 1e-6 USDC); the remainder stays in the wallet as cash. */
export function planExecution(legs: LegInput[], amountUsd: number): Plan {
  if (!(amountUsd > 0) || amountUsd > MAINNET_MAX_USD) throw new Error(`Amount must be > 0 and <= $${MAINNET_MAX_USD}.`);
  const total = BigInt(Math.round(amountUsd * 1e6));
  const planned = legs.map((l) => {
    const amountIn = (total * BigInt(l.weightBps)) / 10_000n;
    const unit = 10 ** l.decimals;
    const tokens = Number(amountIn) / 1e6 / l.referencePrice;
    const referenceOut = l.referencePrice > 0 ? BigInt(Math.floor(tokens * unit)) : 0n;
    return { ...l, amountIn, referenceOut, referenceShares: tokens * l.multiplier };
  });
  const approveAmount = planned.reduce((a, l) => a + l.amountIn, 0n);
  return { amountUsd, legs: planned.filter((l) => l.amountIn > 0n), approveAmount, cashUsdc: total - approveAmount };
}

/** amountOutMin = quoted output reduced by the max-impact/slippage setting (basis points, rounded down). */
export function minOut(quotedOut: bigint, maxSlippagePct: number): bigint {
  const bps = BigInt(Math.round(maxSlippagePct * 100));
  if (bps < 0n || bps >= 10_000n) throw new Error("Invalid slippage");
  return (quotedOut * (10_000n - bps)) / 10_000n;
}

/**
 * amountOutMinimum for one leg: quotedOut x (1 - tolerance), integer math, rounded down.
 * Never 0 and never above the quote; throws instead (the leg must not be sent).
 */
export function legMinOut(quotedOut: bigint, tolerancePct: number): bigint {
  if (quotedOut <= 0n) throw new Error("No quote for this leg");
  if (!(tolerancePct > 0)) throw new Error("Slippage tolerance must be above 0%");
  const m = minOut(quotedOut, tolerancePct);
  if (m <= 0n) throw new Error("Quote too small: minimum received would be 0");
  return m > quotedOut ? quotedOut : m;
}

/** "Minimum received: 0.001234 SNDKc ≈ 0.009872 shares (slippage tolerance 0.5%)" (shares = tokens x multiplier). */
export function minReceivedLabel(p: { minOut: bigint; decimals: number; multiplier: number; symbol: string; tolerancePct: number }): string {
  const tokens = Number(p.minOut) / 10 ** p.decimals;
  const shares = p.multiplier !== 1 ? ` ≈ ${(tokens * p.multiplier).toFixed(6)} shares` : "";
  return `Minimum received: ${tokens.toFixed(6)} ${p.symbol}${shares} (slippage tolerance ${p.tolerancePct}%)`;
}

export type RequoteResult = { ok: true; amountOutMin: bigint } | { ok: false; reason: string };

/**
 * Right before signing a leg: the fresh quote must still be within the gap limit of the reference and must not have
 * fallen more than the tolerance below the quote shown at confirmation. Otherwise the leg is aborted with a reason.
 * amountOutMin always comes from the fresh quote, so it can never sit above the price actually on offer.
 */
export function requoteLeg(p: { ticker: string; shownQuote: bigint; freshQuote: bigint; referenceOut: bigint; maxGapPct: number; tolerancePct: number }): RequoteResult {
  if (!quoteWithinGap(p.freshQuote, p.referenceOut, p.maxGapPct)) {
    return { ok: false, reason: `${p.ticker}: fresh quote is more than ${p.maxGapPct}% away from the reference price. Leg aborted.` };
  }
  if (p.freshQuote < minOut(p.shownQuote, p.tolerancePct)) {
    return { ok: false, reason: `${p.ticker}: quote fell more than ${p.tolerancePct}% since confirmation. Leg aborted.` };
  }
  try {
    return { ok: true, amountOutMin: legMinOut(p.freshQuote, p.tolerancePct) };
  } catch (e) {
    return { ok: false, reason: `${p.ticker}: ${(e as Error).message}. Leg aborted.` };
  }
}

/** Fresh quote must stay within the gap limit of the reference-implied output, else abort. */
export function quoteWithinGap(quotedOut: bigint, referenceOut: bigint, maxGapPct: number): boolean {
  if (referenceOut <= 0n || quotedOut <= 0n) return false;
  const diff = quotedOut > referenceOut ? quotedOut - referenceOut : referenceOut - quotedOut;
  return Number(diff) / Number(referenceOut) <= maxGapPct / 100;
}

// ---------------------------------------------------------------------------- tx builders

export interface TxRequest {
  to: Address;
  data: Hex;
  value: 0n;
}

/** Appends the ERC-8021 Builder Code suffix (when configured) to the calldata. */
function withSuffix(data: Hex, suffix?: Hex): Hex {
  return suffix ? (`${data}${suffix.slice(2)}` as Hex) : data;
}

export function buildApprove(amount: bigint, suffix?: Hex): TxRequest {
  if (amount <= 0n) throw new Error("Nothing to approve");
  return {
    to: USDC_BASE,
    data: withSuffix(encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [AERO_SWAP_ROUTER, amount] }), suffix),
    value: 0n,
  };
}

/**
 * Gas limit for a swap. The Aerodrome tokenized-stock pools call a swap hook that checks gasleft(), so a plain
 * eth_estimateGas result is a few hundred gas short and the swap reverts with "IG" (observed on a Base mainnet
 * fork: estimate 503,868 vs ~504,700 required). Pad by 50% with a 600k floor; unused gas is not charged.
 */
export function swapGasLimit(estimate: bigint): bigint {
  const padded = (estimate * 3n) / 2n;
  return padded > 600_000n ? padded : 600_000n;
}

/** Resets the router's USDC allowance to 0 (cleanup after an interrupted run). */
export function buildRevoke(suffix?: Hex): TxRequest {
  return {
    to: USDC_BASE,
    data: withSuffix(encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [AERO_SWAP_ROUTER, 0n] }), suffix),
    value: 0n,
  };
}

export function buildSwap(
  p: { token: Address; tickSpacing: number; amountIn: bigint; amountOutMin: bigint; recipient: Address; deadline: bigint },
  suffix?: Hex,
): TxRequest {
  if (p.amountOutMin <= 0n) throw new Error("amountOutMin must be > 0");
  const data = encodeFunctionData({
    abi: swapRouterAbi,
    functionName: "exactInputSingle",
    args: [
      {
        tokenIn: USDC_BASE,
        tokenOut: p.token,
        tickSpacing: p.tickSpacing,
        recipient: p.recipient,
        deadline: p.deadline,
        amountIn: p.amountIn,
        amountOutMinimum: p.amountOutMin,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
  return { to: AERO_SWAP_ROUTER, data: withSuffix(data, suffix), value: 0n };
}

export const formatUsdc = (v: bigint) => `$${(Number(v) / Number(USDC_UNIT)).toFixed(2)}`;
