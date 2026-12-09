import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { NOTHING_TO_BUY, nothingToBuyReason } from "@/lib/basket/generate";
import { evaluate } from "@/lib/evaluate";
import { previewStatus } from "@/lib/previewStatus";
import { receiptFrom } from "@/lib/client/store";
import { mainnetPathState } from "@/lib/mainnet/execution";
import { DEFAULT_CHECKS } from "@/config/defaults";
import type { TokenSnapshot } from "@/lib/types";

const ny = (iso: string) => DateTime.fromISO(iso, { zone: "America/New_York" }).toJSDate();
const sec = (d: Date) => Math.floor(d.getTime() / 1000);
const now = ny("2026-12-07T11:00"); // regular session

function snap(ticker: string): TokenSnapshot {
  return {
    address: `0x${ticker}`,
    ticker,
    symbol: `${ticker}c`,
    name: ticker,
    decimals: 18,
    multiplierWad: "1000000000000000000",
    multiplier: 1,
    apiMultiplier: 1,
    pending: null,
    pausedFeatures: [],
    apiPausedFeatures: [],
    oracle: { feed: "0xfeed", description: `Coinbase ${ticker}`, answer: 100, updatedAt: sec(now) - 60, roundId: "1", paused: false },
    nav: { price: 100, updatedAt: null },
    quote: { source: "aerodrome-metaquoter", priceUsd: 100.2, spotUsd: 100.19, impactPct: 0.01, notionalUsd: 10, at: now.getTime() },
    openGap: { priorClose: 99, priorCloseAt: 0, sessionPrint: 100, sessionPrintAt: 0 },
    announcements: [],
    errors: [],
  };
}

// The reported repro: Frontier (3 stocks), $10, max 30%, cash buffer 10%, min order $5 -> every leg is $3.
const frontier = [snap("TSLA"), snap("SPCX"), snap("NVDA")];
const dustRules = { amountUsd: 10, maxPerStockPct: 30, cashBufferPct: 10, minOrderUsd: 5 };
const MSG = "All legs are below the $5 minimum order. Lower the minimum order or raise the amount.";

describe("nothing to buy (invested = 0)", () => {
  const e = evaluate(frontier, dustRules, DEFAULT_CHECKS, now);

  it("dust-only basket: invested 0, not executable, never 'Blocked by 0 checks'", () => {
    expect(e.basket.investedUsd).toBe(0);
    expect(e.blockingReasons).toEqual([]);
    expect(e.nothingToBuy).toBe(MSG);
    expect(e.canExecute).toBe(false);
    const s = previewStatus(e, false, false);
    expect(s.badge).toBe("Nothing to buy");
    expect(s.detail).toBe(MSG);
    expect(s.actionsDisabledReason).toBe(MSG);
    expect(s.badge).not.toMatch(/Blocked by 0/);
  });

  it("buy / schedule / mainnet are disabled with the same reason", () => {
    expect(previewStatus(e, true, false).actionsDisabledReason).toBe(MSG); // also while refreshing
    const m = mainnetPathState({
      flagOn: true,
      connected: true,
      chainId: 8453,
      canExecute: e.canExecute,
      blockingReasons: e.blockingReasons,
      nothingToBuy: e.nothingToBuy,
      replay: false,
      eligibilityConfirmed: true,
      amountUsd: 10,
      dataAgeSec: 5,
    });
    expect(m.enabled).toBe(false);
    expect(m.reasons).toEqual([`Nothing to buy: ${MSG}`]);
  });

  it("one leg above the minimum -> executable and actions enabled", () => {
    // $20 with a 30% cap: legs of $6 each clear the $5 minimum.
    const ok = evaluate(frontier, { ...dustRules, amountUsd: 20 }, DEFAULT_CHECKS, now);
    expect(ok.basket.investedUsd).toBeGreaterThan(0);
    expect(ok.nothingToBuy).toBeNull();
    expect(ok.canExecute).toBe(true);
    const s = previewStatus(ok, false, false);
    expect(s.badge).toBe("All checks pass — executable now");
    expect(s.actionsDisabledReason).toBeNull();
  });

  it("simulated scheduler run is skipped and logged with NothingToBuy", () => {
    const r = receiptFrom(e, "Frontier", dustRules, "sched-1");
    expect(r.status).toBe("skipped");
    expect(r.reasons).toEqual([`${NOTHING_TO_BUY}: ${MSG}`]);
    expect(r.legs).toEqual([]);
  });

  it("non-dust empty basket gets a generic reason (keeper path uses minOrderUsd = 0)", () => {
    const keeperRules = { amountUsd: 10, maxPerStockPct: 30, cashBufferPct: 100, minOrderUsd: 0 };
    const k = evaluate(frontier, keeperRules, DEFAULT_CHECKS, now);
    expect(k.nothingToBuy).toBe("No leg can be bought with these rules; the whole amount stays in cash.");
    expect(k.canExecute).toBe(false);
    expect(nothingToBuyReason({ investedUsd: 0.01, notes: [] }, 5)).toBeNull();
  });

  it("a blocked basket with failing checks still reads 'Blocked by N checks'", () => {
    const closed = evaluate(frontier, { ...dustRules, amountUsd: 20 }, DEFAULT_CHECKS, ny("2026-12-05T11:00"));
    expect(previewStatus(closed, false, false).badge).toMatch(/^Blocked by \d+ checks?$/);
  });
});
