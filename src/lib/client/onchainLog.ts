"use client";

import { useEffect, useState } from "react";

/** One BasketScheduler event on Base Sepolia, as returned by GET /api/onchain-log. */
export interface LogEvent {
  name: string;
  id?: string;
  tx: string;
  at: number;
  reason?: string;
  detail?: string;
  legIndex?: number;
  run?: number;
  investedUsd?: number;
  cashUsd?: number;
  ticker?: string;
  quote?: number;
  oracle?: number;
  units?: number;
  amountUsd?: number;
}

export interface OnchainSchedule {
  nextRunAt: number;
  runs: number;
  active: boolean;
}

export interface OnchainLogData {
  configured: boolean;
  scheduler?: string;
  events: LogEvent[];
  schedules?: Record<string, OnchainSchedule>;
  error?: string;
}

// One shared poller for every component that shows onchain data (landing history, activity, schedules list).
let cache: OnchainLogData | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<(d: OnchainLogData) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function refresh() {
  inflight ??= fetch("/api/onchain-log")
    .then((r) => r.json() as Promise<OnchainLogData>)
    .then((d) => {
      cache = d;
      listeners.forEach((l) => l(d));
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
    });
}

/** Real events read from the Sepolia contract. Polls every 30 s while at least one component is mounted. */
export function useOnchainLog(): OnchainLogData | null {
  const [data, setData] = useState<OnchainLogData | null>(cache);
  useEffect(() => {
    listeners.add(setData);
    refresh();
    timer ??= setInterval(refresh, 30_000);
    return () => {
      listeners.delete(setData);
      if (!listeners.size && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  return data;
}
