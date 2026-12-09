"use client";

import type { Evaluation } from "@/lib/evaluate";
import { NOTHING_TO_BUY, type BasketRules } from "@/lib/basket/generate";

export type Cadence = "daily" | "weekly" | "monthly";

export interface LocalSchedule {
  id: string;
  themeId: string;
  themeName: string;
  rules: BasketRules;
  cadence: Cadence;
  createdAt: number;
  nextRunAt: number;
  active: boolean;
  mode: "simulate" | "sepolia";
  onchainId?: string;
  txHash?: string;
  lastSkipAt?: number;
}

export interface MainnetLeg {
  ticker: string;
  token: string;
  usdcIn: string;
  minOut: string;
  quotedOut: string;
  /** Token units actually received (from the swap receipt's Transfer log). */
  received?: string;
  tx?: string;
  status: "confirmed" | "failed" | "not-sent" | "aborted";
  /** Why the leg was not sent (status "aborted"). */
  reason?: string;
}

export interface Receipt {
  id: string;
  /** SIMULATED: nothing onchain. MAINNET: real, user-signed Base mainnet transactions (tx hashes below). */
  kind: "SIMULATED" | "MAINNET";
  mainnet?: { chainId: 8453; account: string; approveTx?: string; legs: MainnetLeg[] };
  scheduleId?: string;
  themeName: string;
  at: number;
  status: "executed" | "skipped";
  reasons: string[];
  legs: { ticker: string; usd: number; tokens: number; price: number; reference: number | null; deviationPct: number | null }[];
  cashUsd: number;
  amountUsd: number;
  /** Set when produced in Replay mode: capture time (unix ms) of the stored snapshot. Never live data. */
  replayOf?: number;
}

const SKEY = "bw-schedules-v1";
const RKEY = "bw-receipts-v1";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: the app keeps working in memory */
  }
}

export const store = {
  schedules: () => read<LocalSchedule[]>(SKEY, []),
  saveSchedules: (s: LocalSchedule[]) => write(SKEY, s),
  receipts: () => read<Receipt[]>(RKEY, []),
  saveReceipts: (r: Receipt[]) => write(RKEY, r.slice(0, 200)),
};

export const CADENCE_MS: Record<Cadence, number> = {
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
  monthly: 30 * 86_400_000,
};

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

/** Build a SIMULATED receipt from an evaluation. Writes nothing onchain. */
export function receiptFrom(e: Evaluation, themeName: string, rules: BasketRules, scheduleId?: string, replayOf?: number): Receipt {
  const executed = e.canExecute;
  const reasons = e.nothingToBuy ? [`${NOTHING_TO_BUY}: ${e.nothingToBuy}`] : e.blockingReasons;
  return {
    id: uid(),
    kind: "SIMULATED",
    scheduleId,
    themeName,
    at: e.now,
    status: executed ? "executed" : "skipped",
    reasons: executed ? [] : reasons,
    legs: e.basket.legs.map((l) => {
      const te = e.tokens.find((t) => t.token.address === l.address);
      return { ticker: l.ticker, usd: l.usd, tokens: l.tokens, price: l.priceUsd, reference: te?.reference ?? null, deviationPct: te?.deviationPct ?? null };
    }),
    cashUsd: e.basket.cashUsd,
    amountUsd: rules.amountUsd,
    ...(replayOf ? { replayOf } : {}),
  };
}
