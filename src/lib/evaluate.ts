/**
 * Glue: snapshot + rules + settings -> basket + every pre-trade check.
 * Pure (no I/O). Used by the preview UI and by the keeper.
 */
import { generateBasket, nothingToBuyReason, type Basket, type BasketRules } from "./basket/generate";
import {
  allPass,
  checkGap,
  checkMarketOpen,
  checkMultiplier,
  checkNavCrossCheck,
  checkOpenGap,
  checkOracleFresh,
  checkSlippage,
  checkStress,
  type CheckResult,
  type StressScenario,
} from "./checks";
import { getExecutionWindow, mostRecentSessionOpen, type ExecutionWindow } from "./market/session";
import { NAV_FEED_HEARTBEAT_SEC, tokenByAddress } from "@/config/tokens";
import type { CheckSettings } from "@/config/defaults";
import type { TokenSnapshot } from "./types";

export interface TokenEvaluation {
  token: TokenSnapshot;
  reference: number | null;
  quote: number | null;
  deviationPct: number | null;
  checks: CheckResult[];
  /** Token excluded from the basket (paused / corporate action), with reason. */
  excludedReason?: string;
}

export interface Evaluation {
  now: number;
  market: ExecutionWindow;
  basket: Basket;
  marketCheck: CheckResult;
  basketChecks: CheckResult[];
  tokens: TokenEvaluation[];
  stress: StressScenario[];
  /** Set when the basket has no investable legs (invested = 0): why nothing would be bought. */
  nothingToBuy: string | null;
  /** True only if there is something to buy and every check (basket + every included token) passes. */
  canExecute: boolean;
  blockingReasons: string[];
}

export function evaluate(tokens: TokenSnapshot[], rules: BasketRules, s: CheckSettings, now: Date): Evaluation {
  const market = getExecutionWindow(now, s.sessionMarginMinutes);
  const marketCheck = checkMarketOpen(market);
  const sessionOpenAt = market.sessionOpen && market.session ? market.session.open : null;
  const lastOpen = mostRecentSessionOpen(now);

  const tokenEvals: TokenEvaluation[] = tokens.map((t) => {
    const reference = t.oracle?.answer ?? null;
    const quote = t.quote?.priceUsd ?? null;
    const multiplierCheck = checkMultiplier(
      t.ticker,
      { multiplier: t.multiplier, pending: t.pending, activeAnnouncements: t.announcements.filter((a) => a.active) },
      now,
      s.multiplierLookaheadHours,
    );
    let excludedReason: string | undefined;
    if (t.pausedFeatures.includes(0)) excludedReason = "token transfers are paused onchain";
    else if (t.oracle?.paused) excludedReason = "price feed is paused";
    else if (multiplierCheck.status === "fail") excludedReason = multiplierCheck.reason;

    const checks: CheckResult[] = [
      checkOracleFresh(t.ticker, t.oracle, now, {
        heartbeatSec: tokenByAddress(t.address)?.heartbeatSec ?? NAV_FEED_HEARTBEAT_SEC,
        graceMinutes: s.oracleGraceMinutes,
        sessionOpenAt: lastOpen,
        tokenPaused: t.pausedFeatures.includes(0),
      }),
      checkNavCrossCheck(t.ticker, reference, t.nav, s.maxGapPct),
      checkGap(t.ticker, quote, reference, s.maxGapPct),
      checkOpenGap({
        ticker: t.ticker,
        priorClose: t.openGap?.priorClose ?? null,
        sessionPrint: t.openGap?.sessionPrint ?? null,
        sessionOpenAt,
        now,
        thresholdPct: s.openGapPct,
        holdMinutes: s.openGapHoldMinutes,
      }),
      checkSlippage(t.ticker, t.quote?.impactPct ?? null, s.maxSlippagePct),
      multiplierCheck,
    ];
    return {
      token: t,
      reference,
      quote,
      deviationPct: reference && quote ? ((quote - reference) / reference) * 100 : null,
      checks,
      excludedReason,
    };
  });

  const basket = generateBasket(
    tokenEvals.map((e) => ({
      address: e.token.address,
      ticker: e.token.ticker,
      priceUsd: e.quote ?? e.reference ?? 0,
      decimals: e.token.decimals,
      multiplier: e.token.multiplier,
      excludedReason: e.excludedReason ?? (e.reference || e.quote ? undefined : "no price available"),
    })),
    rules,
  );
  const { result: stressCheck, scenarios } = checkStress(basket, s.minCashAfterStressPct);

  const included = tokenEvals.filter((e) => basket.legs.some((l) => l.address === e.token.address));
  const basketChecks = [marketCheck, stressCheck];
  const all = [...basketChecks, ...included.flatMap((e) => e.checks)];
  // "pending" checks (e.g. open gap before the session) only occur while the market check already fails.
  const blocking = all.filter((c) => c.status === "fail");
  const nothingToBuy = nothingToBuyReason(basket, rules.minOrderUsd);
  const canExecute = !nothingToBuy && basket.legs.length > 0 && allPass(all);
  return {
    now: now.getTime(),
    market,
    basket,
    marketCheck,
    basketChecks,
    tokens: tokenEvals,
    stress: scenarios,
    nothingToBuy,
    canExecute,
    blockingReasons: blocking.map((c) => (c.ticker ? `${c.ticker}: ${c.label} — ${c.reason}` : `${c.label} — ${c.reason}`)),
  };
}
