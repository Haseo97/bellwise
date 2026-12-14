"use client";

import { m } from "motion/react";
import { DateTime } from "luxon";
import { basescanSepolia } from "@/config/deployment";
import { useOnchainLog } from "@/lib/client/onchainLog";
import type { Receipt } from "@/lib/client/store";
import VERIFIED_RUNS from "@/data/mainnet-runs.json";
import { formatLeg } from "@/lib/formatLeg";
import { historicalDetail } from "@/lib/logGroups";
import { mainnetLegFigures } from "@/lib/mainnet/legFigures";

interface VerifiedRun {
  account: string;
  approve: { tx: string; at: number; amount: string };
  legs: { ticker?: string; tx: string; usdcIn: string; usdcPaid?: string; received: string }[];
  usdcInTotal: string;
}
/** User-signed Base mainnet runs, recorded from chain data by scripts/verify-mainnet-run.ts (never hand-typed). */
const verifiedRuns = VERIFIED_RUNS as VerifiedRun[];
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const fmt = (ms: number) =>
  DateTime.fromMillis(ms, { zone: "America/New_York" }).toFormat(
    "ccc d LLL, HH:mm 'ET'",
  );

/**
 * Real BasketExecuted events read from the Base Sepolia contract (paper ledger). No placeholder rows:
 * if nothing has executed yet, it says so.
 */
export function ExecutionHistory({
  compact = false,
  mainnet = [],
}: {
  compact?: boolean;
  mainnet?: Receipt[];
}) {
  const data = useOnchainLog();
  const executed =
    data?.events.filter((e) => e.name === "BasketExecuted") ?? [];
  const skipped =
    data?.events.filter((e) => e.name === "ExecutionSkipped") ?? [];
  // The 5 most recent runs, newest first (events are sorted by time, descending).
  const shown = executed.slice(0, 5);

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="display text-2xl">Execution history</h3>
        <span className="text-xs text-muted">
          Real onchain events only ·{" "}
          {verifiedRuns.length
            ? "verified Base mainnet runs (user-signed) + "
            : ""}
          Base Sepolia paper ledger (no funds)
        </span>
      </div>
      {verifiedRuns.length > 0 && (
        <ul
          className="mt-4 space-y-2 text-sm"
          aria-label="Verified Base mainnet runs"
        >
          {verifiedRuns
            .slice()
            .reverse()
            .slice(0, compact ? 2 : 10)
            .map((r) => (
              <li
                key={r.approve.tx}
                className="rounded-[var(--radius)] border border-line p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num rounded bg-fg px-1.5 py-0.5 text-[10px] tracking-widest text-bg">
                    MAINNET
                  </span>
                  <span className="rounded bg-good-soft px-1.5 py-0.5 text-xs font-medium text-good">
                    Executed
                  </span>
                  <span className="num">
                    ${(Number(r.usdcInTotal) / 1e6).toFixed(2)} USDC ·{" "}
                    {r.legs.length} legs
                  </span>
                  <span className="ml-auto text-xs text-muted">
                    {fmt(r.approve.at)} · user-signed by{" "}
                    <a
                      className="num underline"
                      href={`https://basescan.org/address/${r.account}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {short(r.account)}
                    </a>
                  </span>
                </div>
                <p className="num mt-1 text-xs text-muted">
                  {r.legs.map((l) => (
                    <span key={l.tx} className="block">
                      {formatLeg(mainnetLegFigures(l))}
                    </span>
                  ))}
                </p>
                <p className="num mt-1 flex flex-wrap gap-x-4 text-xs text-muted [&_a]:inline-block [&_a]:py-1">
                  <a
                    className="underline"
                    href={`https://basescan.org/tx/${r.approve.tx}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    approve ${(Number(r.approve.amount) / 1e6).toFixed(2)} ↗
                  </a>
                  {r.legs.map((l) => (
                    <a
                      key={l.tx}
                      className="underline"
                      href={`https://basescan.org/tx/${l.tx}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {l.ticker} swap ↗
                    </a>
                  ))}
                </p>
              </li>
            ))}
        </ul>
      )}
      {mainnet.some(
        (r) =>
          !verifiedRuns.some(
            (v) =>
              v.approve.tx.toLowerCase() ===
              r.mainnet?.approveTx?.toLowerCase(),
          ),
      ) && (
        <ul
          className="mt-4 space-y-2 text-sm"
          aria-label="Mainnet executions from this browser"
        >
          {mainnet
            .filter(
              (r) =>
                !verifiedRuns.some(
                  (v) =>
                    v.approve.tx.toLowerCase() ===
                    r.mainnet?.approveTx?.toLowerCase(),
                ),
            )
            .slice(0, compact ? 3 : 10)
            .map((r) => (
              <li
                key={r.id}
                className="rounded-[var(--radius)] border border-line p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num rounded bg-fg px-1.5 py-0.5 text-[10px] tracking-widest text-bg">
                    MAINNET
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs font-medium ${r.status === "executed" ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}
                  >
                    {r.status === "executed" ? "Executed" : "Incomplete"}
                  </span>
                  <span>{r.themeName}</span>
                  <span className="ml-auto text-xs text-muted">
                    {fmt(r.at)} · signed in your wallet, stored in this browser
                  </span>
                </div>
                <p className="num mt-1 flex flex-wrap gap-x-4 text-xs text-muted [&_a]:inline-block [&_a]:py-1">
                  {r.mainnet?.approveTx && (
                    <a
                      className="underline"
                      href={`https://basescan.org/tx/${r.mainnet.approveTx}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      approve ↗
                    </a>
                  )}
                  {r.mainnet?.legs
                    .filter((l) => l.tx)
                    .map((l) => (
                      <a
                        key={l.tx}
                        className="underline"
                        href={`https://basescan.org/tx/${l.tx}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {l.ticker} swap ↗
                      </a>
                    ))}
                </p>
              </li>
            ))}
        </ul>
      )}
      {!data && <div className="skeleton mt-4 h-16 w-full" />}
      {data && !data.configured && (
        <p className="mt-3 text-sm text-muted">
          Onchain contract not configured in this build.
        </p>
      )}
      {data?.error && (
        <p className="mt-3 text-sm text-bad">
          History unavailable: {data.error}
        </p>
      )}
      {data?.configured && !data.error && executed.length === 0 && (
        <p className="mt-3 text-sm text-muted">
          No executed runs yet. Runs only execute inside the regular US session.
        </p>
      )}
      {shown.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm">
          {shown.map((e, i) => {
            const fills = data!.events.filter(
              (f) => f.name === "LegFilled" && f.tx === e.tx,
            );
            return (
              <m.li
                key={e.tx}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0, transition: { delay: i * 0.05 } }}
                className="rounded-[var(--radius)] border border-line p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-good-soft px-1.5 py-0.5 text-xs font-medium text-good">
                    Executed · run {e.run}
                  </span>
                  <span>Schedule #{e.id}</span>
                  <span className="num text-muted">
                    ${e.investedUsd?.toFixed(2)} invested · $
                    {e.cashUsd?.toFixed(2)} cash
                  </span>
                  <a
                    className="num ml-auto text-xs text-muted underline"
                    href={basescanSepolia(`tx/${e.tx}`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {fmt(e.at)} · tx {e.tx.slice(0, 8)}… ↗
                  </a>
                </div>
                {!compact && fills.length > 0 && (
                  <p className="num mt-1 text-xs text-muted">
                    {fills.map((f) => (
                      <span key={`${f.tx}-${f.ticker}`} className="block">
                        {formatLeg({ ticker: f.ticker ?? "?", units: f.units, fill: f.quote, oracle: f.oracle })}
                      </span>
                    ))}
                  </p>
                )}
              </m.li>
            );
          })}
        </ul>
      )}
      {data?.configured && skipped.length > 0 && (
        <p className="mt-3 text-xs text-muted">
          {skipped.length} skipped run{skipped.length === 1 ? "" : "s"} logged
          onchain. Latest skip {fmt(skipped[0].at)}, reason at the time:{" "}
          {historicalDetail(skipped[0].detail ?? skipped[0].reason ?? "").slice(0, 180)}
        </p>
      )}
    </div>
  );
}
