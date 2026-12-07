import { describe, expect, it } from "vitest";
import { generateBasket, waterFill, type BasketInputToken } from "@/lib/basket/generate";
import { fromUIAmount, toUIAmount, WAD, impliedUnderlyingPrice, tokenReferencePrice, feedToUsd } from "@/lib/units";

const tok = (ticker: string, priceUsd: number, extra: Partial<BasketInputToken> = {}): BasketInputToken => ({
  address: `0x${ticker}`,
  ticker,
  priceUsd,
  decimals: 8,
  multiplier: 1,
  ...extra,
});

describe("waterFill", () => {
  it("equal weights when the cap does not bind", () => {
    const r = waterFill([1, 1, 1, 1], 80, 30);
    expect(r.weights).toEqual([20, 20, 20, 20]);
    expect(r.remainder).toBe(0);
  });

  it("redistributes from capped items to uncapped items", () => {
    const r = waterFill([3, 1, 1], 90, 40);
    expect(r.weights[0]).toBe(40);
    expect(r.weights[1]).toBeCloseTo(25);
    expect(r.weights[2]).toBeCloseTo(25);
    expect(r.remainder).toBeCloseTo(0);
  });

  it("returns a remainder when the cap makes 100% impossible", () => {
    const r = waterFill([1, 1, 1], 100, 25);
    expect(r.weights).toEqual([25, 25, 25]);
    expect(r.remainder).toBe(25);
  });
});

describe("generateBasket", () => {
  const rules = { amountUsd: 1000, maxPerStockPct: 30, cashBufferPct: 10, minOrderUsd: 5 };

  it("equal-weights 5 stocks after the cash buffer", () => {
    const b = generateBasket([tok("A", 100), tok("B", 200), tok("C", 50), tok("D", 400), tok("E", 10)], rules);
    expect(b.legs).toHaveLength(5);
    for (const l of b.legs) expect(l.weightBps).toBe(1800);
    expect(b.cashBps).toBe(1000);
    expect(b.investedUsd).toBeCloseTo(900, 1);
    expect(b.cashUsd).toBeCloseTo(100, 1);
    expect(b.legs.reduce((a, l) => a + l.weightBps, 0) + b.cashBps).toBe(10000);
  });

  it("3 stocks with a 25% cap: remainder goes to cash and the UI is told", () => {
    const b = generateBasket([tok("A", 100), tok("B", 100), tok("C", 100)], { ...rules, maxPerStockPct: 25, cashBufferPct: 0 });
    expect(b.legs.map((l) => l.weightBps)).toEqual([2500, 2500, 2500]);
    expect(b.cashBps).toBe(2500);
    expect(b.cashUsd).toBeCloseTo(250);
    expect(b.notes.some((n) => n.kind === "cap-remainder" && n.message.includes("25%"))).toBe(true);
  });

  it("rounds DOWN to token decimals and keeps the rounding in cash", () => {
    const b = generateBasket([tok("A", 3)], { amountUsd: 10, maxPerStockPct: 100, cashBufferPct: 0, minOrderUsd: 0, }, );
    // $10 / $3 = 3.33333333 (8 decimals, floored)
    expect(b.legs[0].rawUnits).toBe(333333333n);
    expect(b.legs[0].tokens).toBeCloseTo(3.33333333, 8);
    expect(b.legs[0].usd).toBeLessThanOrEqual(10);
    expect(b.cashUsd).toBeGreaterThanOrEqual(0);
  });

  it("respects token decimals other than 8", () => {
    const b = generateBasket([tok("A", 7, { decimals: 2 })], { amountUsd: 100, maxPerStockPct: 100, cashBufferPct: 0, minOrderUsd: 0 });
    expect(b.legs[0].rawUnits).toBe(1428n); // 14.28 tokens
    expect(b.legs[0].usd).toBeCloseTo(99.96, 2);
    expect(b.cashUsd).toBeCloseTo(0.04, 2);
  });

  it("drops dust below the minimum order into cash", () => {
    const b = generateBasket([tok("A", 10), tok("B", 10), tok("C", 10), tok("D", 10)], { amountUsd: 20, maxPerStockPct: 30, cashBufferPct: 0, minOrderUsd: 6 });
    expect(b.legs).toHaveLength(0);
    expect(b.cashUsd).toBe(20);
    expect(b.cashBps).toBe(10000);
    expect(b.notes.filter((n) => n.kind === "dust")).toHaveLength(4);
  });

  it("excludes tokens with a reason and re-weights the rest", () => {
    const b = generateBasket([tok("A", 10), tok("B", 10, { excludedReason: "price feed is paused" }), tok("C", 10)], { ...rules, maxPerStockPct: 50 });
    expect(b.legs.map((l) => l.ticker)).toEqual(["A", "C"]);
    expect(b.legs.map((l) => l.weightBps)).toEqual([4500, 4500]);
    expect(b.excluded[0]).toMatchObject({ ticker: "B", reason: "price feed is paused" });
  });

  it("computes underlying shares through the multiplier (1 token != 1 share)", () => {
    const b = generateBasket([tok("S", 800, { multiplier: 8 })], { amountUsd: 800, maxPerStockPct: 100, cashBufferPct: 0, minOrderUsd: 0 });
    expect(b.legs[0].tokens).toBeCloseTo(1, 6);
    expect(b.legs[0].underlyingShares).toBeCloseTo(8, 6);
  });

  it("all cash when nothing is eligible", () => {
    const b = generateBasket([tok("A", 10, { excludedReason: "x" })], rules);
    expect(b.legs).toHaveLength(0);
    expect(b.cashUsd).toBe(1000);
    expect(b.notes.some((n) => n.kind === "empty")).toBe(true);
  });

  it("weights never exceed the cap and bps always sum to 10000", () => {
    for (let n = 1; n <= 6; n++) {
      for (const cap of [10, 15, 20, 33, 50, 100]) {
        for (const cash of [0, 5, 10, 25]) {
          const tokens = Array.from({ length: n }, (_, i) => tok(`T${i}`, 50 + i));
          const b = generateBasket(tokens, { amountUsd: 10_000, maxPerStockPct: cap, cashBufferPct: cash, minOrderUsd: 1 });
          for (const l of b.legs) expect(l.weightBps).toBeLessThanOrEqual(cap * 100);
          expect(b.legs.reduce((a, l) => a + l.weightBps, 0) + b.cashBps).toBe(10000);
          expect(b.cashBps).toBeGreaterThanOrEqual(cash * 100);
        }
      }
    }
  });
});

describe("multiplier units (ERC-8056)", () => {
  it("toUIAmount / fromUIAmount round-trip at 1.0005", () => {
    const m = 1_000_500_389_301_980_200n; // ~1.0005 WAD
    const raw = 10n ** 8n;
    const ui = toUIAmount(raw, m);
    expect(ui).toBe(100050038n);
    expect(fromUIAmount(ui, m)).toBeLessThanOrEqual(raw);
    expect(raw - fromUIAmount(ui, m)).toBeLessThanOrEqual(1n);
  });

  it("a 2-for-1 split doubles UI units", () => {
    expect(toUIAmount(5n * 10n ** 8n, 2n * WAD)).toBe(10n * 10n ** 8n);
  });

  it("token reference price = underlying x multiplier", () => {
    expect(tokenReferencePrice(100, 8)).toBe(800);
    expect(impliedUnderlyingPrice(800, 8)).toBe(100);
    expect(feedToUsd(13703045532n)).toBeCloseTo(137.03045532, 8);
  });
});
