import { describe, expect, it } from "vitest";
import { decodeFunctionData } from "viem";
import {
  AERO_SWAP_ROUTER,
  MAINNET_MAX_USD,
  buildApprove,
  buildRevoke,
  buildSwap,
  swapGasLimit,
  erc20Abi,
  mainnetExecutionEnabled,
  mainnetPathState,
  minOut,
  planExecution,
  quoteWithinGap,
  swapRouterAbi,
  type PathInput,
} from "@/lib/mainnet/execution";
import { USDC_BASE } from "@/config/tokens";

const NVDA = "0xb20000000000000000000078ee7ce2fE4908108C" as const;
const SNDK = "0xb200000000000000000000397293Cb8cda9a10c5" as const;

describe("mainnet path gating", () => {
  const ok: PathInput = {
    flagOn: true,
    connected: true,
    chainId: 8453,
    canExecute: true,
    blockingReasons: [],
    replay: false,
    eligibilityConfirmed: true,
    amountUsd: 10,
    dataAgeSec: 5,
  };
  it("flag off -> path hidden", () => {
    expect(mainnetPathState({ ...ok, flagOn: false })).toEqual({ visible: false, enabled: false, reasons: [] });
    expect(mainnetExecutionEnabled(undefined)).toBe(false);
    expect(mainnetExecutionEnabled("")).toBe(false);
    expect(mainnetExecutionEnabled("1")).toBe(true);
  });
  it("enabled only when everything holds", () => {
    expect(mainnetPathState(ok)).toEqual({ visible: true, enabled: true, reasons: [] });
  });
  it("any failing check -> button disabled with the check's reason", () => {
    const s = mainnetPathState({ ...ok, canExecute: false, blockingReasons: ["MSFT: Oracle fresh — No update since the previous session (frozen feed)."] });
    expect(s.enabled).toBe(false);
    expect(s.reasons).toEqual(["MSFT: Oracle fresh — No update since the previous session (frozen feed)."]);
  });
  it("wrong chain, no wallet, no eligibility, over cap, replay", () => {
    expect(mainnetPathState({ ...ok, chainId: 84532 }).reasons[0]).toMatch(/Switch your wallet to Base mainnet/);
    expect(mainnetPathState({ ...ok, connected: false }).reasons[0]).toBe("Connect a wallet.");
    expect(mainnetPathState({ ...ok, eligibilityConfirmed: false }).reasons).toEqual([
      "Confirm eligibility (not a U.S. person; tokenized stocks available in your jurisdiction).",
    ]);
    expect(mainnetPathState({ ...ok, amountUsd: MAINNET_MAX_USD + 0.01 }).reasons[0]).toMatch(/above the \$25 cap/);
    expect(mainnetPathState({ ...ok, replay: true }).enabled).toBe(false);
  });
  it("stale or unknown live data -> disabled", () => {
    expect(mainnetPathState({ ...ok, dataAgeSec: 91 }).reasons).toEqual(["Live data is older than 90 s; waiting for a fresh refresh."]);
    expect(mainnetPathState({ ...ok, dataAgeSec: null }).enabled).toBe(false);
    expect(mainnetPathState({ ...ok, dataAgeSec: 90 }).enabled).toBe(true);
  });
});

describe("amount math", () => {
  const legs = [
    { ticker: "NVDA", token: NVDA, weightBps: 4500, decimals: 8, multiplier: 1.000538, referencePrice: 130.77 },
    // SNDK: multiplier 8 -> one token is 8 shares; NAV per token = underlying x 8.
    { ticker: "SNDK", token: SNDK, weightBps: 4500, decimals: 8, multiplier: 8, referencePrice: 724.8 },
  ];
  it("splits by weight, keeps the cash buffer in the wallet, approval = exact sum", () => {
    const p = planExecution(legs, 10);
    expect(p.legs.map((l) => l.amountIn)).toEqual([4_500_000n, 4_500_000n]);
    expect(p.approveAmount).toBe(9_000_000n);
    expect(p.cashUsdc).toBe(1_000_000n);
  });
  it("applies the multiplier: tokens from the per-token NAV, shares = tokens x multiplier", () => {
    const p = planExecution(legs, 10);
    const sndk = p.legs[1];
    expect(sndk.referenceOut).toBe(620_860n); // 4.5 / 724.8 = 0.0062086 tokens (8 decimals)
    expect(sndk.referenceShares).toBeCloseTo((4.5 / 724.8) * 8, 9); // ~0.0497 underlying shares
    expect(p.legs[0].referenceOut).toBe(3_441_156n); // 4.5 / 130.77
  });
  it("rejects amounts above the cap or zero", () => {
    expect(() => planExecution(legs, MAINNET_MAX_USD + 1)).toThrow(/<= \$25/);
    expect(() => planExecution(legs, 0)).toThrow();
  });
  it("amountOutMin = quote reduced by the max-impact setting, rounded down", () => {
    expect(minOut(1_000_000n, 0.5)).toBe(995_000n);
    expect(minOut(3_441_157n, 0.5)).toBe(3_423_951n);
    expect(() => minOut(1n, 100)).toThrow();
  });
  it("fresh quote must stay within the gap limit of the reference", () => {
    expect(quoteWithinGap(1_005_000n, 1_000_000n, 1)).toBe(true);
    expect(quoteWithinGap(1_011_000n, 1_000_000n, 1)).toBe(false);
    expect(quoteWithinGap(0n, 1_000_000n, 1)).toBe(false);
  });
});

describe("transaction builders", () => {
  const suffix = "0x62635f35376f74756377760b0080218021802180218021802180218021" as const;
  it("approve is for the exact amount to the router, with the builder code suffix", () => {
    const tx = buildApprove(9_000_000n, suffix);
    expect(tx.to).toBe(USDC_BASE);
    expect(tx.data.endsWith(suffix.slice(2))).toBe(true);
    const d = decodeFunctionData({ abi: erc20Abi, data: tx.data.slice(0, tx.data.length - (suffix.length - 2)) as `0x${string}` });
    expect(d.functionName).toBe("approve");
    expect(d.args).toEqual([AERO_SWAP_ROUTER, 9_000_000n]);
    expect(() => buildApprove(0n)).toThrow();
  });
  it("swap sets amountOutMinimum from the quote and the pool's tick spacing", () => {
    const tx = buildSwap({ token: NVDA, tickSpacing: 10, amountIn: 4_500_000n, amountOutMin: 3_423_951n, recipient: "0x000000000000000000000000000000000000dEaD", deadline: 1n });
    expect(tx.to).toBe(AERO_SWAP_ROUTER);
    const d = decodeFunctionData({ abi: swapRouterAbi, data: tx.data });
    expect(d.functionName).toBe("exactInputSingle");
    expect(d.args[0]).toMatchObject({ tokenIn: USDC_BASE, tokenOut: NVDA, tickSpacing: 10, amountIn: 4_500_000n, amountOutMinimum: 3_423_951n, sqrtPriceLimitX96: 0n });
    expect(() => buildSwap({ token: NVDA, tickSpacing: 10, amountIn: 1n, amountOutMin: 0n, recipient: NVDA, deadline: 1n })).toThrow();
  });
});

describe("revoke", () => {
  it("resets the router allowance to exactly 0 on USDC", () => {
    const tx = buildRevoke();
    expect(tx.to).toBe(USDC_BASE);
    const d = decodeFunctionData({ abi: erc20Abi, data: tx.data });
    expect(d.functionName).toBe("approve");
    expect(d.args).toEqual([AERO_SWAP_ROUTER, 0n]);
  });
});

describe("swap gas limit", () => {
  it("pads the estimate by 50% with a 600k floor (pool hook checks gasleft)", () => {
    expect(swapGasLimit(503_868n)).toBe(755_802n);
    expect(swapGasLimit(300_000n)).toBe(600_000n);
    expect(swapGasLimit(503_868n) > 504_687n).toBe(true);
  });
});
