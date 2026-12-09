import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import {
  checkGap,
  checkMultiplier,
  checkNavCrossCheck,
  checkOpenGap,
  checkOracleFresh,
  checkSlippage,
  checkStress,
  deviationPct,
  stressScenarios,
} from "@/lib/checks";
import { generateBasket } from "@/lib/basket/generate";
import { evaluate } from "@/lib/evaluate";
import { DEFAULT_CHECKS } from "@/config/defaults";
import type { TokenSnapshot } from "@/lib/types";

const ny = (iso: string) => DateTime.fromISO(iso, { zone: "America/New_York" }).toJSDate();
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

describe("oracle freshness (heartbeat-aware)", () => {
  const now = ny("2026-12-07T13:00"); // in session; today's open 09:30 ET
  const todayOpen = ny("2026-12-07T09:30");
  const rule = { heartbeatSec: 86_400, graceMinutes: 30, sessionOpenAt: todayOpen };
  const reading = (updatedAt: number, paused = false) => ({ answer: 137, updatedAt, paused });

  it("passes for a quiet stock updated 3 h ago in this session", () => {
    const r = checkOracleFresh("MSFT", reading(sec(now) - 3 * 3600), now, rule);
    expect(r.status).toBe("pass");
    expect(r.reason).toBe("Last update 3 h 0 min ago, within 24 h heartbeat; updated this session; not paused.");
  });
  it("fails for a feed last updated yesterday before the close (frozen)", () => {
    // Tue 8 Dec 13:00 ET; last round Mon 7 Dec 15:40 ET = 21 h 20 min ago: inside heartbeat + grace, but frozen.
    const tue = ny("2026-12-08T13:00");
    const r = checkOracleFresh("MSFT", reading(sec(ny("2026-12-07T15:40"))), tue, { ...rule, sessionOpenAt: ny("2026-12-08T09:30") });
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/^No update since the previous session \(frozen feed\)/);
  });
  it("fails when the feed is paused, even if fresh", () => {
    const r = checkOracleFresh("NVDA", reading(sec(now) - 60, true), now, rule);
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/paused/);
  });
  it("fails when the token itself is paused", () => {
    const r = checkOracleFresh("NVDA", reading(sec(now) - 60), now, { ...rule, tokenPaused: true });
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/Token transfers are paused/);
  });
  it("fails when updated 25 h ago (beyond heartbeat + grace)", () => {
    const r = checkOracleFresh("NVDA", reading(sec(now) - 25 * 3600), now, { ...rule, sessionOpenAt: null });
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/older than the 24 h heartbeat \+ 30 min grace/);
  });
  it("passes at exactly heartbeat + grace when the session rule does not apply", () => {
    const r = checkOracleFresh("NVDA", reading(sec(now) - (86_400 + 1800)), now, { ...rule, sessionOpenAt: null });
    expect(r.status).toBe("pass");
  });
  it("fails on missing / invalid readings and future timestamps", () => {
    expect(checkOracleFresh("X", null, now, rule).status).toBe("fail");
    expect(checkOracleFresh("X", { answer: 0, updatedAt: sec(now), paused: false }, now, rule).status).toBe("fail");
    expect(checkOracleFresh("X", { answer: 1, updatedAt: sec(now) + 3600, paused: false }, now, rule).status).toBe("fail");
  });
});

describe("Chainlink vs Coinbase nav_price cross-check", () => {
  it("passes when they agree", () => {
    expect(checkNavCrossCheck("NVDA", 130.7673, { price: 130.7673, updatedAt: "2026-12-07T17:03:24Z" }, 1).status).toBe("pass");
  });
  it("fails when they disagree by more than the gap limit", () => {
    const r = checkNavCrossCheck("NVDA", 130, { price: 132, updatedAt: null }, 1);
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/1\.52% apart, over the 1\.0% gap limit/);
  });
  it("fails closed when nav_price is unavailable", () => {
    expect(checkNavCrossCheck("NVDA", 130, null, 1).status).toBe("fail");
  });
});

describe("gap check", () => {
  it("computes symmetric deviation", () => {
    expect(deviationPct(101, 100)).toBeCloseTo(1);
    expect(deviationPct(99, 100)).toBeCloseTo(1);
  });
  it("passes at the limit and fails above it", () => {
    expect(checkGap("A", 100.99, 100, 1).status).toBe("pass");
    const r = checkGap("A", 101.5, 100, 1);
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/1\.50% above/);
    expect(checkGap("A", 98, 100, 1).reason).toMatch(/below/);
  });
  it("fails without quote or reference", () => {
    expect(checkGap("A", null, 100, 1).status).toBe("fail");
    expect(checkGap("A", 100, null, 1).status).toBe("fail");
  });
});

describe("open-gap check", () => {
  const open = ny("2026-12-07T09:30");
  const base = { ticker: "A", priorClose: 100, sessionOpenAt: open, thresholdPct: 3, holdMinutes: 30 };
  it("is pending before the session", () => {
    expect(checkOpenGap({ ...base, sessionPrint: 100, sessionOpenAt: null, now: ny("2026-12-07T08:00") }).status).toBe("pending");
  });
  it("passes on a small gap", () => {
    expect(checkOpenGap({ ...base, sessionPrint: 102, now: ny("2026-12-07T09:40") }).status).toBe("pass");
  });
  it("holds on a big gap until N minutes after the open", () => {
    const r = checkOpenGap({ ...base, sessionPrint: 95, now: ny("2026-12-07T09:45") });
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/down 5\.00%/);
    expect(r.reason).toMatch(/15 more min/);
    expect(checkOpenGap({ ...base, sessionPrint: 95, now: ny("2026-12-07T10:00") }).status).toBe("pass");
  });
  it("fails without data during the session", () => {
    expect(checkOpenGap({ ...base, priorClose: null, sessionPrint: 100, now: ny("2026-12-07T10:00") }).status).toBe("fail");
  });
});

describe("stress check", () => {
  const basket = generateBasket(
    ["A", "B", "C"].map((t, i) => ({ address: t, ticker: t, priceUsd: 10 + i, decimals: 8, multiplier: 1 })),
    { amountUsd: 1000, maxPerStockPct: 40, cashBufferPct: 10, minOrderUsd: 1 },
  );
  it("produces uniform and single-name scenarios", () => {
    const s = stressScenarios(basket, 5);
    expect(s.map((x) => x.id)).toEqual(["u5", "u10", "u20", "single30"]);
    const u20 = s.find((x) => x.id === "u20")!;
    expect(u20.lossUsd).toBeCloseTo(basket.investedUsd * 0.2, 1);
    expect(u20.valueUsd).toBeCloseTo(basket.cashUsd + basket.investedUsd * 0.8, 1);
    const single = s.find((x) => x.id === "single30")!;
    const largest = Math.max(...basket.legs.map((l) => l.usd));
    expect(single.lossUsd).toBeCloseTo(largest * 0.3, 1);
  });
  it("passes when cash buffer meets the minimum", () => {
    expect(checkStress(basket, 5).result.status).toBe("pass");
  });
  it("fails when the cash buffer is below the minimum", () => {
    const noCash = generateBasket([{ address: "A", ticker: "A", priceUsd: 10, decimals: 8, multiplier: 1 }], {
      amountUsd: 100,
      maxPerStockPct: 100,
      cashBufferPct: 0,
      minOrderUsd: 1,
    });
    const r = checkStress(noCash, 5).result;
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/below your 5% minimum/);
  });
});

describe("slippage check", () => {
  it("blocks impact above max slippage", () => {
    expect(checkSlippage("A", 0.2, 0.5).status).toBe("pass");
    expect(checkSlippage("A", 0.51, 0.5).status).toBe("fail");
    expect(checkSlippage("A", null, 0.5).status).toBe("fail");
  });
});

describe("multiplier / corporate action check", () => {
  const now = ny("2026-12-07T11:00");
  it("skips a token with a multiplier change inside 24h", () => {
    const r = checkMultiplier("A", { multiplier: 1, pending: { newMultiplier: 2, effectiveAt: sec(now) + 3600 * 5 }, activeAnnouncements: [] }, now, 24);
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/1\.000000 → 2\.000000 in 5\.0 h/);
  });
  it("ignores a change further out or already effective", () => {
    expect(checkMultiplier("A", { multiplier: 1, pending: { newMultiplier: 2, effectiveAt: sec(now) + 3600 * 30 }, activeAnnouncements: [] }, now, 24).status).toBe("pass");
    expect(checkMultiplier("A", { multiplier: 2, pending: { newMultiplier: 2, effectiveAt: sec(now) - 10 }, activeAnnouncements: [] }, now, 24).status).toBe("pass");
  });
  it("skips a token with an active announcement", () => {
    const r = checkMultiplier("A", { multiplier: 1, pending: null, activeAnnouncements: [{ description: "Stock Split" }] }, now, 24);
    expect(r.status).toBe("fail");
    expect(r.reason).toMatch(/Stock Split/);
  });
});

function snap(ticker: string, over: Partial<TokenSnapshot> = {}, now = ny("2026-12-07T11:00")): TokenSnapshot {
  return {
    address: `0x${ticker}`,
    ticker,
    symbol: `${ticker}c`,
    name: ticker,
    decimals: 8,
    multiplierWad: "1000000000000000000",
    multiplier: 1,
    apiMultiplier: 1,
    pending: null,
    pausedFeatures: [],
    apiPausedFeatures: [],
    oracle: { feed: "0xfeed", description: `Coinbase ${ticker}`, answer: 100, updatedAt: sec(now) - 60, roundId: "1", paused: false },
    nav: { price: 100, updatedAt: null },
    quote: { source: "aerodrome-metaquoter", priceUsd: 100.2, spotUsd: 100.19, impactPct: 0.01, notionalUsd: 500, at: now.getTime() },
    openGap: { priorClose: 99, priorCloseAt: 0, sessionPrint: 100, sessionPrintAt: 0 },
    announcements: [],
    errors: [],
    ...over,
  };
}

describe("evaluate (integration of all checks)", () => {
  const rules = { amountUsd: 500, maxPerStockPct: 40, cashBufferPct: 10, minOrderUsd: 5 };
  const settings = { ...DEFAULT_CHECKS };

  it("can execute when everything passes during the session", () => {
    const now = ny("2026-12-07T11:00");
    const e = evaluate([snap("A"), snap("B"), snap("C")], rules, settings, now);
    expect(e.market.open).toBe(true);
    expect(e.blockingReasons).toEqual([]);
    expect(e.canExecute).toBe(true);
    expect(e.basket.legs).toHaveLength(3);
  });

  it("is blocked when the market is closed (weekend)", () => {
    const now = ny("2026-12-05T11:00");
    const e = evaluate([snap("A", {}, now)], rules, settings, now);
    expect(e.canExecute).toBe(false);
    expect(e.blockingReasons[0]).toMatch(/US market open — US market closed for the weekend/);
    // pending checks (open gap before the session) are not listed as noise
    expect(e.blockingReasons.some((r) => r.includes("Open gap"))).toBe(false);
  });

  it("excludes a paused token with a visible reason and still builds the rest", () => {
    const now = ny("2026-12-07T11:00");
    const paused = snap("B");
    paused.oracle = { ...paused.oracle!, paused: true };
    const e = evaluate([snap("A"), paused, snap("C")], rules, settings, now);
    expect(e.basket.legs.map((l) => l.ticker)).toEqual(["A", "C"]);
    expect(e.basket.excluded[0]).toMatchObject({ ticker: "B", reason: "price feed is paused" });
    expect(e.canExecute).toBe(true);
  });

  it("is blocked by a quote that deviates more than 1% from the reference", () => {
    const now = ny("2026-12-07T11:00");
    const off = snap("B", { quote: { source: "aerodrome-metaquoter", priceUsd: 102, spotUsd: 102, impactPct: 0.01, notionalUsd: 500, at: 0 } });
    const e = evaluate([snap("A"), off], rules, settings, now);
    expect(e.canExecute).toBe(false);
    expect(e.blockingReasons.some((r) => r.startsWith("B: Quote vs reference"))).toBe(true);
  });

  it("passes a quiet stock (last round 3 h ago, after today's open)", () => {
    const now = ny("2026-12-07T13:00");
    const quiet = snap("B");
    quiet.oracle = { ...quiet.oracle!, updatedAt: sec(now) - 3 * 3600 };
    const e = evaluate([snap("A", {}, now), quiet], rules, settings, now);
    expect(e.blockingReasons).toEqual([]);
    expect(e.canExecute).toBe(true);
  });

  it("is blocked by a feed frozen since the previous session", () => {
    const now = ny("2026-12-08T13:00");
    const frozen = snap("B");
    frozen.oracle = { ...frozen.oracle!, updatedAt: sec(ny("2026-12-07T15:00")) }; // 22 h ago, previous session
    const e = evaluate([snap("A", {}, now), frozen], rules, settings, now);
    expect(e.canExecute).toBe(false);
    expect(e.blockingReasons.some((r) => r.startsWith("B: Oracle fresh — No update since the previous session (frozen feed)"))).toBe(true);
  });

  it("is blocked when Chainlink and the API nav_price disagree", () => {
    const now = ny("2026-12-07T11:00");
    const bad = snap("B", { nav: { price: 103, updatedAt: "2026-12-07T15:59:00Z" } });
    const e = evaluate([snap("A"), bad], rules, settings, now);
    expect(e.canExecute).toBe(false);
    expect(e.blockingReasons.some((r) => r.startsWith("B: Oracle vs Coinbase NAV"))).toBe(true);
  });

  it("on a holiday the market check fails first", () => {
    const now = ny("2026-12-25T11:00");
    const e = evaluate([snap("A", {}, now)], rules, settings, now);
    expect(e.canExecute).toBe(false);
    expect(e.blockingReasons[0]).toMatch(/^US market open — US market closed: Christmas/);
  });
});

describe("API sync check (nav-cross)", () => {
  it("passes with the sync-check wording and keeps the same pass/fail threshold", () => {
    const ok = checkNavCrossCheck("NVDA", 130.88, { price: 130.88, updatedAt: null }, 1);
    expect(ok.status).toBe("pass");
    expect(ok.reason).toBe("Coinbase API nav_price matches the Chainlink feed (same source, sync check).");
    expect(checkNavCrossCheck("NVDA", 100, { price: 101.5, updatedAt: null }, 1).status).toBe("fail");
  });
});
