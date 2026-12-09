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
  legMinOut,
  minOut,
  minReceivedLabel,
  planExecution,
  requoteLeg,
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

describe("slippage tolerance on mainnet legs", () => {
  // $1.80 USDC (6 decimals) into a B20 token (8 decimals); NVDA at ~$131.60 quotes ~0.01367781 tokens.
  const usdcIn = 1_800_000n;
  const quoteNvda = 1_367_781n;

  it("amountOutMin = quote x (1 - tolerance), rounded down, at 0.5% and 1%", () => {
    expect(legMinOut(quoteNvda, 0.5)).toBe((quoteNvda * 9950n) / 10000n); // 1_360_942.095 -> 1_360_942
    expect(legMinOut(quoteNvda, 0.5)).toBe(1_360_942n);
    expect(legMinOut(quoteNvda, 1)).toBe(1_354_103n); // 1_354_103.19 -> floor
    expect(legMinOut(quoteNvda, 0.5) < quoteNvda).toBe(true);
    void usdcIn;
  });

  it("works the same for 18-decimal tokens (integer math, no float rounding)", () => {
    const q18 = 13_677_810_000_000_001n; // 0.013677810000000001 tokens
    expect(legMinOut(q18, 0.5)).toBe((q18 * 9950n) / 10000n);
    expect(legMinOut(q18, 0.5) % 1n).toBe(0n);
  });

  it("never 0 and never above the quote", () => {
    expect(() => legMinOut(0n, 0.5)).toThrow(/No quote/);
    expect(() => legMinOut(1n, 0.5)).toThrow(/would be 0/);
    expect(() => legMinOut(quoteNvda, 0)).toThrow(/above 0%/);
    for (const tol of [0.05, 0.5, 1, 3]) expect(legMinOut(quoteNvda, tol) <= quoteNvda).toBe(true);
  });

  it("shows minimum received per leg, with shares for the SNDK x8 multiplier", () => {
    // SNDK: 1 token = 8 shares. 0.00184 token quote at 0.5% -> min 183080 units (8 decimals).
    const m = legMinOut(184_000n, 0.5);
    expect(m).toBe(183_080n);
    expect(minReceivedLabel({ minOut: m, decimals: 8, multiplier: 8, symbol: "SNDKc", tolerancePct: 0.5 })).toBe(
      "Minimum received: 0.001831 SNDKc ≈ 0.014646 shares (slippage tolerance 0.5%)",
    );
    expect(minReceivedLabel({ minOut: 1_354_103n, decimals: 8, multiplier: 1, symbol: "NVDAc", tolerancePct: 1 })).toBe(
      "Minimum received: 0.013541 NVDAc (slippage tolerance 1%)",
    );
  });

  it("re-quote: min comes from the fresh quote, never from the older (higher) one", () => {
    // Price moved 0.3% against us after confirmation: still within tolerance, min must sit below the fresh quote.
    const fresh = (quoteNvda * 9970n) / 10000n;
    const r = requoteLeg({ ticker: "NVDA", shownQuote: quoteNvda, freshQuote: fresh, referenceOut: quoteNvda, maxGapPct: 1, tolerancePct: 0.5 });
    expect(r).toEqual({ ok: true, amountOutMin: legMinOut(fresh, 0.5) });
    if (r.ok) expect(r.amountOutMin < fresh).toBe(true);
  });

  it("re-quote aborts the leg with a reason when the quote fell beyond tolerance or the gap", () => {
    const fell = (quoteNvda * 9940n) / 10000n; // -0.6% vs 0.5% tolerance
    expect(requoteLeg({ ticker: "NVDA", shownQuote: quoteNvda, freshQuote: fell, referenceOut: quoteNvda, maxGapPct: 1, tolerancePct: 0.5 })).toEqual({
      ok: false,
      reason: "NVDA: quote fell more than 0.5% since confirmation. Leg aborted.",
    });
    const gap = requoteLeg({ ticker: "NVDA", shownQuote: quoteNvda, freshQuote: quoteNvda, referenceOut: (quoteNvda * 10200n) / 10000n, maxGapPct: 1, tolerancePct: 0.5 });
    expect(gap.ok).toBe(false);
    if (!gap.ok) expect(gap.reason).toMatch(/more than 1% away from the reference/);
  });
});
