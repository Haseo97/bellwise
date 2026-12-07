import { parseAbi } from "viem";

/** B20 Asset (tokenized stock) reads. Precompile: no bytecode on basescan, but callable. */
export const b20Abi = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function uiMultiplier() view returns (uint256)",
  "function newUIMultiplier() view returns (uint256)",
  "function effectiveAt() view returns (uint256)",
  "function isPaused(uint8 feature) view returns (bool)",
]);

/** Chainlink AggregatorV3 proxy. */
export const aggregatorAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function getRoundData(uint80 roundId) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

/**
 * Coinbase onchain oracle registry read by the NAV feeds (multiplier + pause flag).
 * Address from docs.base.org (list-tokenized-stocks), ABI verified on Sourcify.
 */
export const ORACLE_REGISTRY = "0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD" as const;
export const oracleRegistryAbi = parseAbi(["function getOracleParams(address token) view returns (uint256 multiplier, bool paused)"]);

/** Aerodrome MetaDEX (Slipstream CL) factory + Metaquoter on Base. Verified onchain: pool.factory() == factory. */
export const AERO_METADEX_FACTORY = "0x9CB220581b91b0C83223012FE69688b92aD07a76" as const;
export const AERO_METAQUOTER = "0x1dDfeC5058180C207F55BB77D95AcDd0d8227868" as const;
export const aeroPoolAbi = parseAbi([
  "function factory() view returns (address)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
]);
export const metaquoterAbi = parseAbi([
  "function quoteExactInput(address[] pools, address tokenIn, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList)",
]);

/** B20 Announcement event topic (verified on a GOOGLc cash-dividend tx). */
export const ANNOUNCEMENT_TOPIC = "0xccebf8218a62875909564adef86a6f4df81503cb617221e793357d62f8e813f7" as const;
