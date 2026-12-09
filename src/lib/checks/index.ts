/**
 * Pre-trade checks. Pure functions: every input is passed in, every output is a
 * CheckResult with a plain-English reason. All checks must pass to execute.
 */
import type { ExecutionWindow, MarketStatus } from "../market/session";
import type { Basket } from "../basket/generate";

export type CheckStatus = "pass" | "fail" | "pending";

export type CheckId = "market-open" | "oracle-fresh" | "nav-cross" | "gap" | "open-gap" | "stress" | "slippage" | "multiplier";

export interface CheckResult {
  id: CheckId;
  label: string;
  status: CheckStatus;
  reason: string;
  ticker?: string;
}

const pct = (x: number, d = 2) => `${x.toFixed(d)}%`;
const mins = (ms: number) => Math.round(ms / 60_000);

// 1. Market open --------------------------------------------------------------
export function checkMarketOpen(status: MarketStatus | ExecutionWindow): CheckResult {
  const w = "headline" in status ? status : null;
  return {
    id: "market-open",
    label: "US market open",
    status: status.open ? "pass" : "fail",
    reason: !w ? status.detail : status.open ? `${w.headline}. ${w.subline}.` : `${status.detail} ${w.headline}. ${w.subline}.`,
  };
}

// 2. Oracle freshness ---------------------------------------------------------
export interface OracleReading {
  answer: number;
  /** unix seconds */
  updatedAt: number;
  /** Feed / registry pause flag; null if unknown. */
  paused: boolean | null;
}

export interface FreshnessRule {
  /** Feed heartbeat, seconds (24 h for the Chainlink tokenized-stock feeds). */
  heartbeatSec: number;
  /** Grace on top of the heartbeat, minutes (default 30). */
  graceMinutes: number;
  /** Open of the most recent regular session (null if unknown). Rounds before it are frozen values. */
  sessionOpenAt: Date | null;
  /** Token-level pause state (B20 transfer pause); a paused token is never fresh. */
  tokenPaused?: boolean;
}

const heartbeatLabel = (sec: number) => (sec % 3600 === 0 ? `${sec / 3600} h` : `${Math.round(sec / 60)} min`);

/**
 * Heartbeat-aware oracle freshness. Fresh only if ALL hold:
 *  1. not paused (feed pause flag and token pause state),
 *  2. now - updatedAt <= heartbeat + grace,
 *  3. updatedAt is at/after the most recent regular-session open (never a value frozen since the previous session).
 * The gap check (quote vs reference) stays the primary guard against a wrong price.
 */
export function checkOracleFresh(ticker: string, o: OracleReading | null, now: Date, rule: FreshnessRule): CheckResult {
  const base = { id: "oracle-fresh" as const, label: "Oracle fresh", ticker };
  if (!o || !(o.answer > 0) || !o.updatedAt) return { ...base, status: "fail", reason: "No valid oracle reading." };
  if (o.paused) return { ...base, status: "fail", reason: "Price feed is paused (corporate action or issuer pause). Holding the last value; not executing." };
  if (rule.tokenPaused) return { ...base, status: "fail", reason: "Token transfers are paused onchain; not executing." };
  const ageMs = now.getTime() - o.updatedAt * 1000;
  if (ageMs < -60_000) return { ...base, status: "fail", reason: "Oracle timestamp is in the future." };
  const hb = heartbeatLabel(rule.heartbeatSec);
  const maxAgeMs = rule.heartbeatSec * 1000 + rule.graceMinutes * 60_000;
  if (ageMs > maxAgeMs) {
    return {
      ...base,
      status: "fail",
      reason: `Last update ${formatAge(ageMs)} ago, older than the ${hb} heartbeat + ${rule.graceMinutes} min grace (stale feed).`,
    };
  }
  if (rule.sessionOpenAt && o.updatedAt * 1000 < rule.sessionOpenAt.getTime()) {
    return {
      ...base,
      status: "fail",
      reason: `No update since the previous session (frozen feed). Last update ${formatAge(ageMs)} ago, before the latest 09:30 ET open.`,
    };
  }
  return {
    ...base,
    status: "pass",
    reason: `Last update ${formatAge(ageMs)} ago, within ${hb} heartbeat; updated this session; not paused.`,
  };
}

// 2b. Cross-check: Chainlink value vs Coinbase API nav_price ------------------------
export function checkNavCrossCheck(
  ticker: string,
  oracleAnswer: number | null,
  nav: { price: number; updatedAt: string | null } | null,
  maxGapPct: number,
): CheckResult {
  const base = { id: "nav-cross" as const, label: "Oracle vs Coinbase NAV", ticker };
  if (oracleAnswer == null || !(oracleAnswer > 0)) return { ...base, status: "fail", reason: "No oracle value to cross-check." };
  if (!nav || !(nav.price > 0)) {
    return { ...base, status: "fail", reason: "Coinbase API nav_price unavailable; cannot cross-check the oracle value." };
  }
  const d = deviationPct(oracleAnswer, nav.price);
  const when = nav.updatedAt ? ` (API updated ${nav.updatedAt.replace("T", " ").replace(/\.\d+/, "").replace("Z", " UTC")})` : "";
  if (d > maxGapPct) {
    return {
      ...base,
      status: "fail",
      reason: `Chainlink $${oracleAnswer.toFixed(2)} vs API nav_price $${nav.price.toFixed(2)}${when}: ${pct(d)} apart, over the ${pct(maxGapPct, 1)} gap limit.`,
    };
  }
  // Both values come from the same Chainlink source, so this is a sync check, not an independent price check.
  return { ...base, status: "pass", reason: "Coinbase API nav_price matches the Chainlink feed (same source, sync check)." };
}

export function formatAge(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} days`;
}

// 3. Gap: execution quote vs reference ----------------------------------------
export function deviationPct(quote: number, reference: number): number {
  if (!(reference > 0)) return Infinity;
  return (Math.abs(quote - reference) / reference) * 100;
}

export function checkGap(ticker: string, quote: number | null, reference: number | null, maxGapPct: number): CheckResult {
  const base = { id: "gap" as const, label: "Quote vs reference", ticker };
  if (quote == null || !(quote > 0)) return { ...base, status: "fail", reason: "No execution quote available." };
  if (reference == null || !(reference > 0)) return { ...base, status: "fail", reason: "No reference price available." };
  const d = deviationPct(quote, reference);
  const dir = quote > reference ? "above" : "below";
  if (d > maxGapPct) {
    return { ...base, status: "fail", reason: `Quote is ${pct(d)} ${dir} the reference price (limit ${pct(maxGapPct, 1)}).` };
  }
  return { ...base, status: "pass", reason: `Quote is ${pct(d)} ${dir} the reference price (limit ${pct(maxGapPct, 1)}).` };
}

// 4. Open gap ------------------------------------------------------------------
export interface OpenGapInput {
  ticker: string;
  /** Reference value at the prior regular-session close. */
  priorClose: number | null;
  /** First reference print of today's regular session (or the latest value if none yet). */
  sessionPrint: number | null;
  /** Today's session open; null if not in a session today. */
  sessionOpenAt: Date | null;
  now: Date;
  thresholdPct: number;
  holdMinutes: number;
}

export function checkOpenGap(i: OpenGapInput): CheckResult {
  const base = { id: "open-gap" as const, label: "Open gap", ticker: i.ticker };
  if (!i.sessionOpenAt || i.now < i.sessionOpenAt) {
    return { ...base, status: "pending", reason: "Evaluated once the regular session opens." };
  }
  if (i.priorClose == null || i.sessionPrint == null || !(i.priorClose > 0)) {
    return { ...base, status: "fail", reason: "Prior close or today's first print unavailable." };
  }
  const gap = ((i.sessionPrint - i.priorClose) / i.priorClose) * 100;
  const holdUntil = new Date(i.sessionOpenAt.getTime() + i.holdMinutes * 60_000);
  if (Math.abs(gap) > i.thresholdPct) {
    if (i.now < holdUntil) {
      return {
        ...base,
        status: "fail",
        reason: `Opened ${gap > 0 ? "up" : "down"} ${pct(Math.abs(gap))} vs prior close (limit ${pct(i.thresholdPct, 1)}). Holding ${mins(holdUntil.getTime() - i.now.getTime())} more min until ${i.holdMinutes} min after the open.`,
      };
    }
    return { ...base, status: "pass", reason: `Gap ${pct(gap)} exceeded the limit, but the ${i.holdMinutes} min hold after the open has elapsed.` };
  }
  return { ...base, status: "pass", reason: `Gap vs prior close ${pct(gap)} (limit ${pct(i.thresholdPct, 1)}).` };
}

// 5a. Stress -----------------------------------------------------------------
export interface StressScenario {
  id: string;
  label: string;
  /** Resulting basket value (stocks + cash), USD. */
  valueUsd: number;
  lossUsd: number;
  lossPct: number;
  /** Cash share of the shocked value, percent. */
  cashPct: number;
  /** Whether cash after the shock is >= the user's minimum cash percent. */
  ok: boolean;
}

export function stressScenarios(basket: Basket, minCashPct: number): StressScenario[] {
  const total = basket.investedUsd + basket.cashUsd;
  const mk = (id: string, label: string, shock: (i: number) => number): StressScenario => {
    const stocks = basket.legs.reduce((a, l, i) => a + l.usd * (1 + shock(i)), 0);
    const value = stocks + basket.cashUsd;
    const lossUsd = total - value;
    const cashPct = value > 0 ? (basket.cashUsd / value) * 100 : 100;
    return { id, label, valueUsd: value, lossUsd, lossPct: total > 0 ? (lossUsd / total) * 100 : 0, cashPct, ok: cashPct + 1e-9 >= minCashPct };
  };
  const largest = basket.legs.reduce((best, l, i) => (l.usd > (basket.legs[best]?.usd ?? -1) ? i : best), 0);
  const out = [
    mk("u5", "All stocks −5%", () => -0.05),
    mk("u10", "All stocks −10%", () => -0.1),
    mk("u20", "All stocks −20%", () => -0.2),
  ];
  if (basket.legs.length) {
    out.push(mk("single30", `${basket.legs[largest].ticker} −30% (largest weight)`, (i) => (i === largest ? -0.3 : 0)));
  }
  return out;
}

export function checkStress(basket: Basket, minCashPct: number): { result: CheckResult; scenarios: StressScenario[] } {
  const scenarios = stressScenarios(basket, minCashPct);
  const worst = scenarios.reduce((w, s) => (s.lossUsd > w.lossUsd ? s : w), scenarios[0]);
  const failing = scenarios.filter((s) => !s.ok);
  const result: CheckResult = failing.length
    ? {
        id: "stress",
        label: "Stress test",
        status: "fail",
        reason: `Cash buffer is ${pct(failing[0].cashPct, 1)} of value under “${failing[0].label}”, below your ${pct(minCashPct, 0)} minimum.`,
      }
    : {
        id: "stress",
        label: "Stress test",
        status: "pass",
        reason: worst
          ? `Worst case “${worst.label}”: −$${worst.lossUsd.toFixed(2)} (${pct(worst.lossPct, 1)}); cash stays ≥ ${pct(minCashPct, 0)} in every scenario.`
          : "No stock legs to stress.",
      };
  return { result, scenarios };
}

// 5b. Slippage / price impact ---------------------------------------------------
export function checkSlippage(ticker: string, impactPct: number | null, maxSlippagePct: number): CheckResult {
  const base = { id: "slippage" as const, label: "Price impact", ticker };
  if (impactPct == null) return { ...base, status: "fail", reason: "No onchain quote with price impact available." };
  if (impactPct > maxSlippagePct) {
    return { ...base, status: "fail", reason: `Quoted price impact ${pct(impactPct, 3)} exceeds max slippage ${pct(maxSlippagePct, 2)}.` };
  }
  return { ...base, status: "pass", reason: `Quoted price impact ${pct(impactPct, 3)} (max ${pct(maxSlippagePct, 2)}).` };
}

// 6. Multiplier change / corporate action -----------------------------------------
export interface MultiplierState {
  /** Current multiplier. */
  multiplier: number;
  /** Pending ERC-8056 update; effectiveAt in unix seconds. Live only if effectiveAt > now. */
  pending: { newMultiplier: number; effectiveAt: number } | null;
  /** Active (not yet applied) corporate-action announcements. */
  activeAnnouncements: { description: string; uri?: string }[];
}

export function checkMultiplier(ticker: string, s: MultiplierState, now: Date, lookaheadHours: number): CheckResult {
  const base = { id: "multiplier" as const, label: "No pending corporate action", ticker };
  const nowSec = now.getTime() / 1000;
  if (s.pending && s.pending.effectiveAt > nowSec && s.pending.effectiveAt - nowSec <= lookaheadHours * 3600) {
    const h = ((s.pending.effectiveAt - nowSec) / 3600).toFixed(1);
    return {
      ...base,
      status: "fail",
      reason: `Multiplier changes ${s.multiplier.toFixed(6)} → ${s.pending.newMultiplier.toFixed(6)} in ${h} h. Skipping this token until it takes effect.`,
    };
  }
  if (s.activeAnnouncements.length) {
    return { ...base, status: "fail", reason: `Active corporate action: ${s.activeAnnouncements[0].description}. Skipping this token.` };
  }
  return { ...base, status: "pass", reason: `Multiplier ${s.multiplier.toFixed(6)}; no change scheduled within ${lookaheadHours} h.` };
}

export function allPass(results: CheckResult[]): boolean {
  return results.length > 0 && results.every((r) => r.status === "pass");
}
