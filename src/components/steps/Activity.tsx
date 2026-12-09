"use client";

import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";
import { DateTime } from "luxon";
import type { LocalSchedule, Receipt } from "@/lib/client/store";
import { getExecutionWindow, nextEligibleRun } from "@/lib/market/session";
import { useOnchainLog } from "@/lib/client/onchainLog";
import { formatLeg } from "@/lib/formatLeg";
import { mainnetLegFigures } from "@/lib/mainnet/legFigures";
import { useSpring, useVisualTheme } from "../MotionProvider";
import { useNow } from "../hooks";

const fmtRun = (d: Date) => DateTime.fromJSDate(d, { zone: "America/New_York" }).toFormat("ccc d LLL, HH:mm 'ET'");

/** "Next eligible run" = first time the cadence is due AND the execution window is open (holiday/early-close aware). */
function nextRunLabel(s: LocalSchedule, now: Date, onchain?: { nextRunAt: number; runs: number; active: boolean }) {
  if (onchain && !onchain.active) return "cancelled onchain";
  const dueAt = new Date(onchain?.nextRunAt ?? s.nextRunAt);
  const next = nextEligibleRun(dueAt, now);
  const nextTxt = next ? fmtRun(next) : "outside the loaded NYSE calendar";
  const runs = onchain ? ` · ${onchain.runs} executed run${onchain.runs === 1 ? "" : "s"}` : "";
  if (dueAt.getTime() <= now.getTime()) {
    const w = getExecutionWindow(now);
    if (!w.open) return `Due now — waiting for session · next eligible run: ${nextTxt}${runs}`;
    return `Due now — ${s.mode === "simulate" ? "checked within 30 s while this page is open" : "executes at the next keeper tick if all checks pass"}${runs}`;
  }
  return `Next eligible run: ${nextTxt}${runs}`;
}

const fmt = (ms: number) => DateTime.fromMillis(ms, { zone: "America/New_York" }).toFormat("d LLL, HH:mm:ss 'ET'");

export function Activity({
  receipts,
  schedules,
  onCancel,
  onClear,
  onchainLog,
  history,
}: {
  receipts: Receipt[];
  schedules: LocalSchedule[];
  onCancel: (id: string) => void;
  onClear: () => void;
  onchainLog: ReactNode;
  history: ReactNode;
}) {
  const now = useNow(30_000);
  const chain = useOnchainLog();
  const spring = useSpring();
  const vt = useVisualTheme();
  return (
    <section aria-labelledby="act-h" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="act-h" data-step-heading tabIndex={-1} className="outline-none display text-4xl">
          Activity
        </h2>
        {receipts.some((r) => r.kind !== "MAINNET") && (
          <button onClick={onClear} className="text-sm text-muted underline-offset-4 hover:underline">
            Clear simulated receipts
          </button>
        )}
      </div>

      <div className="card p-5 sm:p-6">
        <h3 className="display text-2xl">Schedules</h3>
        {schedules.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No schedules yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {schedules.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <span className="font-medium">{s.themeName}</span> · ${s.rules.amountUsd} · {s.cadence} ·{" "}
                  <span className={`rounded px-1.5 py-0.5 text-xs ${s.mode === "simulate" ? "bg-bg-2" : "bg-accent-soft"}`}>
                    {s.mode === "simulate" ? "SIMULATED" : `Base Sepolia #${s.onchainId ?? "…"}`}
                  </span>
                  <span className="block text-xs text-muted">
                    {!s.active ? "cancelled" : now ? nextRunLabel(s, now, s.mode === "sepolia" && s.onchainId ? chain?.schedules?.[s.onchainId] : undefined) : "…"}
                  </span>
                </span>
                {s.active && s.mode === "simulate" && (
                  <button onClick={() => onCancel(s.id)} className="rounded-[var(--radius)] border border-line px-3 py-1.5 text-xs">
                    Cancel
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Simulated schedules are checked every 30 s while this page is open.</p>
      </div>

      <div className="card p-5 sm:p-6">
        <h3 className="display text-2xl">Receipts</h3>
        {receipts.length === 0 && <p className="mt-3 text-sm text-muted">Nothing yet. Try “Buy now (simulate)” from the preview.</p>}
        <ul className="mt-3 space-y-3">
          <AnimatePresence initial={false}>
            {receipts.map((r, i) => (
              <m.li
                key={r.id}
                layout
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0, transition: { ...spring, delay: Math.min(i, 6) * vt.stagger } }}
                exit={{ opacity: 0 }}
                className="rounded-[var(--radius)] border border-line p-4 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`num rounded px-1.5 py-0.5 text-[10px] tracking-widest ${r.kind === "MAINNET" ? "bg-bad text-bg" : "bg-fg text-bg"}`}>{r.kind}</span>
                  {r.replayOf && (
                    <span className="num rounded bg-accent-soft px-1.5 py-0.5 text-[10px] tracking-widest text-accent" title="Replay of a stored snapshot, not live data">
                      REPLAY · {fmt(r.replayOf)}
                    </span>
                  )}
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${r.status === "executed" ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}>
                    {r.status === "executed" ? "Executed" : r.kind === "MAINNET" ? "Incomplete" : "Skipped"}
                  </span>
                  <span className="font-medium">{r.themeName}</span>
                  <span className="num ml-auto text-xs text-muted">{fmt(r.at)}</span>
                </div>
                {r.kind === "MAINNET" && r.mainnet ? (
                  <ul className="num mt-2 grid gap-0.5 text-xs text-muted">
                    {r.mainnet.approveTx && (
                      <li>
                        USDC approval (exact):{" "}
                        <a className="underline" href={`https://basescan.org/tx/${r.mainnet.approveTx}`} target="_blank" rel="noreferrer">
                          {r.mainnet.approveTx.slice(0, 10)}… ↗
                        </a>
                      </li>
                    )}
                    {r.mainnet.legs.map((l) => (
                      <li key={l.token}>
                        {/* exactInput swap: a confirmed leg paid exactly usdcIn */}
                        {formatLeg(mainnetLegFigures({ ticker: l.ticker, received: l.received, usdcPaid: l.status === "confirmed" ? l.usdcIn : null }))} · $
                        {(Number(l.usdcIn) / 1e6).toFixed(2)} USDC · min {(Number(l.minOut) / 1e8).toFixed(6)} · {l.status}
                        {l.reason ? ` (${l.reason})` : ""}{" "}
                        {l.tx && (
                          <a className="underline" href={`https://basescan.org/tx/${l.tx}`} target="_blank" rel="noreferrer">
                            {l.tx.slice(0, 10)}… ↗
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : r.status === "skipped" ? (
                  <ul className="mt-2 space-y-0.5 text-xs text-muted">
                    {r.reasons.slice(0, 6).map((x) => (
                      <li key={x}>• {x}</li>
                    ))}
                    {r.reasons.length > 6 && <li>• …and {r.reasons.length - 6} more</li>}
                  </ul>
                ) : (
                  <ul className="num mt-2 grid gap-0.5 text-xs text-muted sm:grid-cols-2">
                    {r.legs.map((l) => (
                      <li key={l.ticker}>
                        {formatLeg({ ticker: l.ticker, units: l.tokens, fill: l.price, oracle: l.reference })}
                      </li>
                    ))}
                    <li>USDC cash: ${r.cashUsd.toFixed(2)}</li>
                  </ul>
                )}
              </m.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>

      {history}
      {onchainLog}
    </section>
  );
}
