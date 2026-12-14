"use client";

import { AnimatePresence, m } from "motion/react";
import { useOnchainLog } from "@/lib/client/onchainLog";
import { DateTime } from "luxon";
import { basescanSepolia } from "@/config/deployment";
import { useState } from "react";
import { formatLeg } from "@/lib/formatLeg";
import { LOG_ROWS_COLLAPSED, groupLogRows, historicalDetail } from "@/lib/logGroups";

const et = (ms: number) => DateTime.fromMillis(ms, { zone: "America/New_York" }).toFormat("d LLL HH:mm 'ET'");

export default function OnchainLog() {
  const data = useOnchainLog();
  const [showAll, setShowAll] = useState(false);
  const rows = data ? groupLogRows(data.events) : [];
  const visible = showAll ? rows : rows.slice(0, LOG_ROWS_COLLAPSED);

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="display text-2xl">Keeper log · Base Sepolia</h3>
        {data?.scheduler && (
          <a className="num text-xs text-muted underline" href={basescanSepolia(`address/${data.scheduler}`)} target="_blank" rel="noreferrer">
            BasketScheduler {data.scheduler.slice(0, 8)}…
          </a>
        )}
      </div>
      {!data && <div className="skeleton mt-4 h-24 w-full" />}
      {data && !data.configured && <p className="mt-3 text-sm text-muted">Onchain contract not configured in this build.</p>}
      {data?.error && <p className="mt-3 text-sm text-bad">Log unavailable: {data.error}</p>}
      {data?.configured && data.events.length === 0 && !data.error && <p className="mt-3 text-sm text-muted">No onchain events yet.</p>}
      <ul className="mt-4 space-y-2 text-sm">
        <AnimatePresence initial={false}>
          {data &&
            visible.map(({ event: e, count, firstAt }) => {
              const fills = data.events.filter((f) => f.name === "LegFilled" && f.tx === e.tx);
              return (
                <m.li key={`${e.tx}-${e.name}-${e.legIndex ?? ""}`} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-[var(--radius)] border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                        e.name === "BasketExecuted" ? "bg-good-soft text-good" : e.name === "ExecutionSkipped" ? "bg-bad-soft text-bad" : "bg-bg-2"
                      }`}
                    >
                      {e.name === "BasketExecuted" ? `Executed run ${e.run}` : e.name === "ExecutionSkipped" ? `Skipped${count > 1 ? ` ×${count}` : ""} · ${e.reason}` : e.name}
                    </span>
                    <span>Schedule #{e.id}</span>
                    <a className="num ml-auto text-xs text-muted underline" href={basescanSepolia(`tx/${e.tx}`)} target="_blank" rel="noreferrer">
                      {count > 1 ? `${et(firstAt)} → ${et(e.at)}` : et(e.at)}
                    </a>
                  </div>
                  {e.detail && (
                    <p className="mt-1 text-xs text-muted">
                      {e.name === "ExecutionSkipped" ? `At the time: ${historicalDetail(e.detail)}` : e.detail}
                    </p>
                  )}
                  {e.name === "BasketExecuted" && (
                    <ul className="num mt-1 text-xs text-muted">
                      {fills.map((f) => (
                        <li key={f.ticker}>
                          {formatLeg({ ticker: f.ticker ?? "?", units: f.units, fill: f.quote, oracle: f.oracle })}
                        </li>
                      ))}
                      <li>
                        invested ${e.investedUsd?.toFixed(2)} · cash ${e.cashUsd?.toFixed(2)} · paper ledger, no funds moved
                      </li>
                    </ul>
                  )}
                </m.li>
              );
            })}
        </AnimatePresence>
      </ul>
      {rows.length > LOG_ROWS_COLLAPSED && (
        <button onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} className="mt-3 text-sm text-muted underline-offset-4 hover:underline">
          {showAll ? "Show fewer" : `Show all ${rows.length} entries`}
        </button>
      )}
    </div>
  );
}
