"use client";

import { AnimatePresence, m } from "motion/react";
import { DateTime } from "luxon";
import type { ReactNode } from "react";
import { MainnetOffCard } from "./MainnetOffCard";
import type { Evaluation, TokenEvaluation } from "@/lib/evaluate";
import { formatAge } from "@/lib/checks";
import { previewStatus } from "@/lib/previewStatus";
import { CheckChip } from "../CheckChip";
import { Monogram } from "../Monogram";
import { NumberTicker } from "../NumberTicker";
import { useSpring, useVisualTheme } from "../MotionProvider";
import { DISCLAIMER } from "../Footer";

const CHIP_LABEL: Record<string, string> = {
  "oracle-fresh": "Oracle fresh",
  "nav-cross": "API in sync",
  gap: "Gap ≤ limit",
  "open-gap": "Open gap",
  slippage: "Impact",
  multiplier: "No corp. action",
};

function TokenRow({ e, i, loading }: { e: TokenEvaluation; i: number; loading: boolean }) {
  const spring = useSpring();
  const vt = useVisualTheme();
  const t = e.token;
  const dev = e.deviationPct;
  return (
    <m.li
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0, transition: { ...spring, delay: i * vt.stagger } }}
      className={`border-t border-line py-4 first:border-t-0 ${e.excludedReason ? "opacity-70" : ""}`}
    >
      <div className="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-3 md:grid-cols-[auto_minmax(0,1.3fr)_repeat(4,minmax(0,1fr))] md:items-center">
        <Monogram ticker={t.ticker} />
        <div className="min-w-0">
          <div className="truncate font-medium">{t.name}</div>
          <div className="num truncate text-xs text-muted" title={t.address}>
            {t.symbol} · {t.address.slice(0, 6)}…{t.address.slice(-4)}
          </div>
        </div>
        <dl className="col-span-2 grid grid-cols-4 gap-2 text-sm md:col-span-4 md:contents">
          <div className="md:text-right">
            <dt className="text-[11px] text-muted md:sr-only">Quote</dt>
            <dd>
              <NumberTicker value={e.quote} prefix="$" decimals={2} />
            </dd>
          </div>
          <div className="md:text-right">
            <dt className="text-[11px] text-muted md:sr-only">Reference</dt>
            <dd>
              <NumberTicker value={e.reference} prefix="$" decimals={2} />
            </dd>
          </div>
          <div className="md:text-right">
            <dt className="text-[11px] text-muted md:sr-only">Deviation</dt>
            <dd className={dev != null && Math.abs(dev) > 1 ? "text-bad" : ""}>
              <NumberTicker value={dev} decimals={2} suffix="%" signed />
            </dd>
          </div>
          <div className="md:text-right">
            <dt className="text-[11px] text-muted md:sr-only">Multiplier</dt>
            <dd>
              <NumberTicker value={t.multiplier} decimals={4} suffix="×" />
            </dd>
          </div>
        </dl>
      </div>
      {e.excludedReason ? (
        <p className="mt-3 rounded-[var(--radius)] bg-bad-soft px-3 py-2 text-sm text-bad">Excluded from basket: {e.excludedReason}</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {e.checks.map((c, k) => (
            <CheckChip key={c.id} label={CHIP_LABEL[c.id] ?? c.label} status={c.status} reason={c.reason} loading={loading} delay={(i * 5 + k) * vt.stagger * 0.6} />
          ))}
        </div>
      )}
      {!loading && !e.excludedReason && (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer select-none">Why</summary>
          <ul className="mt-2 space-y-1">
            {e.checks.map((c) => (
              <li key={c.id}>
                <span className={c.status === "pass" ? "text-good" : c.status === "fail" ? "text-bad" : ""}>{c.label}:</span> {c.reason}
              </li>
            ))}
            {t.oracle && (
              <li>
                Feed {t.oracle.feed.slice(0, 8)}… “{t.oracle.description}”, round {t.oracle.roundId.slice(-6)}; quote via{" "}
                {t.quote?.source === "aerodrome-metaquoter" ? `Aerodrome pool ${t.quote.pool?.slice(0, 8)}… for $${t.quote.notionalUsd}` : "n/a"}.
              </li>
            )}
            {t.errors.map((er) => (
              <li key={er}>⚠ {er}</li>
            ))}
          </ul>
        </details>
      )}
    </m.li>
  );
}

export function Preview({
  evaluation,
  loading,
  error,
  onBuy,
  onSchedule,
  onRetry,
  replay,
  onToggleReplay,
  mainnetSlot,
  replayPending = false,
}: {
  mainnetSlot?: ReactNode;
  replayPending?: boolean;
  replay: { capturedAt: number; notionalUsd: number } | null;
  onToggleReplay: (on: boolean) => void;
  evaluation: Evaluation | null;
  loading: boolean;
  error: string | null;
  onBuy: () => void;
  onSchedule: () => void;
  onRetry: () => void;
}) {
  const spring = useSpring();
  const vt = useVisualTheme();

  if (error && !evaluation) {
    return (
      <div className="card p-6">
        <p className="text-bad">Could not load live Base data: {error}</p>
        <button onClick={onRetry} className="mt-4 rounded-[var(--radius)] border border-line px-4 py-2">
          Retry
        </button>
      </div>
    );
  }

  if (!evaluation) {
    return (
      <div className="space-y-4" aria-busy>
        <div className="skeleton h-24 w-full" />
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-20 w-full" />
        ))}
      </div>
    );
  }

  const e = evaluation;
  const status = previewStatus(e, loading, !!replay);
  const blockedWhy = status.actionsDisabledReason;
  const ny = (d: Date | null) => (d ? DateTime.fromJSDate(d, { zone: "America/New_York" }).toFormat("ccc d LLL, HH:mm 'ET'") : "—");
  const replayAt = replay ? DateTime.fromMillis(replay.capturedAt, { zone: "America/New_York" }).toFormat("ccc d LLL yyyy, HH:mm 'ET'") : "";

  return (
    <section aria-labelledby="preview-h" className="space-y-6">
      <AnimatePresence initial={false}>
        {replay && (
          <m.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="note"
            className="rounded-[var(--radius)] border-2 border-dashed border-accent bg-accent-soft px-4 py-3 text-sm"
          >
            <strong className="num tracking-wide">REPLAY of snapshot from {replayAt} — not live data, SIMULATED.</strong>{" "}
            <span className="text-muted">
              Real Base mainnet data captured during a regular US session (quotes for ${replay.notionalUsd} per leg); checks are re-run at the
              capture time. Nothing here reflects current prices.
            </span>
          </m.div>
        )}
      </AnimatePresence>
      <div className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="preview-h" data-step-heading tabIndex={-1} className="outline-none display text-3xl">
              Preview
            </h2>
            <p className="mt-1 text-sm text-muted">
              {replay
                ? `Replay · stored snapshot from ${replayAt}`
                : `Real Base mainnet data · snapshot ${formatAge(Math.max(0, e.now - (e.tokens[0]?.token.quote?.at ?? e.now)))} old`}
            </p>
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={!!replay || replayPending} disabled={replayPending} onChange={(ev) => onToggleReplay(ev.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
              Replay mode <span className="text-xs text-muted">(stored in-session snapshot, for reviewing outside market hours)</span>
            </label>
          </div>
          <AnimatePresence mode="wait">
            <m.div
              key={status.badge}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              role="status"
              className={`rounded-[var(--radius)] px-4 py-2 text-sm font-medium ${
                status.tone === "loading" ? "bg-bg-2 text-muted" : status.tone === "good" ? "bg-good-soft text-good" : status.tone === "neutral" ? "bg-accent-soft text-fg" : "bg-bad-soft text-bad"
              }`}
            >
              {status.badge}
            </m.div>
          </AnimatePresence>
        </div>
        {status.detail && <p className="mt-3 rounded-[var(--radius)] bg-accent-soft px-3 py-2 text-sm">{status.detail}</p>}

        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div>
            <div className="text-xs text-muted">Invested</div>
            <NumberTicker value={e.basket.investedUsd} prefix="$" className="text-2xl" />
          </div>
          <div>
            <div className="text-xs text-muted">Cash (USDC)</div>
            <NumberTicker value={e.basket.cashUsd} prefix="$" className="text-2xl" />
          </div>
          <div>
            <div className="text-xs text-muted">{e.market.open ? "Execution window closes" : "Next execution window"}</div>
            <div className="num text-base">{ny(e.market.open ? e.market.nextClose : e.market.nextOpen)}</div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-1.5">
          {e.basketChecks.map((c, i) => (
            <CheckChip key={c.id} label={c.label} status={c.status} reason={c.reason} loading={loading} delay={i * vt.stagger} />
          ))}
        </div>
        {!loading && (
          <ul className="mt-3 space-y-1 text-sm text-muted">
            {e.basketChecks.map((c) => (
              <li key={c.id}>
                <span className={c.status === "pass" ? "text-good" : "text-bad"}>{c.label}:</span> {c.reason}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card px-5 py-2 sm:px-6">
        <div className="hidden grid-cols-[auto_minmax(0,1.3fr)_repeat(4,minmax(0,1fr))] gap-x-3 border-b border-line py-3 text-xs text-muted md:grid">
          <span className="w-9" />
          <span>Token</span>
          <span className="text-right">Quote (execution)</span>
          <span className="text-right">Reference (oracle)</span>
          <span className="text-right">Deviation</span>
          <span className="text-right">Shares per token</span>
        </div>
        <ul>
          {e.tokens.map((t, i) => (
            <TokenRow key={t.token.address} e={t} i={i} loading={loading} />
          ))}
        </ul>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5 sm:p-6">
          <h3 className="display text-2xl">Basket</h3>
          <ul className="mt-4 space-y-2 text-sm">
            {e.basket.legs.map((l) => (
              <li key={l.address} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <Monogram ticker={l.ticker} size="sm" />
                  <span className="num text-muted">{(l.weightBps / 100).toFixed(2)}%</span>
                </span>
                <span className="num text-right">
                  {l.tokens.toFixed(6)} tok ≈ {l.underlyingShares.toFixed(6)} sh · ${l.usd.toFixed(2)}
                </span>
              </li>
            ))}
            <li className="flex items-center justify-between border-t border-line pt-2">
              <span className="text-muted">USDC cash</span>
              <span className="num">${e.basket.cashUsd.toFixed(2)}</span>
            </li>
          </ul>
          {e.basket.notes.length > 0 && (
            <ul className="mt-4 space-y-1.5 text-xs text-muted">
              {e.basket.notes.map((n) => (
                <li key={n.message}>• {n.message}</li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-muted">
            Token amount ≠ share count. Shares = tokens × multiplier (uiMultiplier, read onchain). Reference price = underlying price ×
            multiplier.
          </p>
        </div>

        <div className="card p-5 sm:p-6">
          <h3 className="display text-2xl">Stress test</h3>
          <ul className="mt-4 space-y-3">
            {e.stress.map((s, i) => (
              <m.li
                key={s.id}
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0, transition: { ...spring, delay: i * vt.stagger } }}
                className="grid grid-cols-[1fr_auto] gap-x-3 text-sm"
              >
                <span>{s.label}</span>
                <span className="num text-right">
                  <NumberTicker value={s.valueUsd} prefix="$" /> <span className="text-bad">(−${s.lossUsd.toFixed(2)})</span>
                </span>
                <span className="col-span-2 text-xs text-muted">
                  Cash {s.cashPct.toFixed(1)}% of value {s.ok ? "· meets minimum" : "· below minimum"}
                </span>
              </m.li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-muted">Hypothetical shocks for risk illustration only. Not a forecast.</p>
        </div>
      </div>

      <div className="card p-5 sm:p-6">
        <p className="text-sm text-muted">{DISCLAIMER}</p>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <m.button
            whileTap={blockedWhy ? undefined : { scale: 0.97 }}
            onClick={onBuy}
            disabled={loading || !!blockedWhy}
            title={blockedWhy ?? undefined}
            aria-describedby={blockedWhy ? "actions-blocked" : undefined}
            className="rounded-[var(--radius)] bg-fg px-5 py-3.5 font-medium text-bg disabled:opacity-50"
          >
            {replay ? "Log replay receipt (simulated)" : "Buy now (simulate)"}
          </m.button>
          <m.button
            whileTap={blockedWhy ? undefined : { scale: 0.97 }}
            onClick={onSchedule}
            disabled={!!blockedWhy}
            title={blockedWhy ?? undefined}
            aria-describedby={blockedWhy ? "actions-blocked" : undefined}
            className="rounded-[var(--radius)] border border-fg px-5 py-3.5 font-medium disabled:opacity-50"
          >
            Schedule recurring buys →
          </m.button>
        </div>
        {blockedWhy && (
          <p id="actions-blocked" className="mt-3 text-sm text-muted">
            Nothing to buy: {blockedWhy}
          </p>
        )}
        <p className="mt-3 text-xs text-muted">Simulation uses real reference prices and real quotes, writes nothing onchain, and is labelled SIMULATED.</p>
      </div>

      {!mainnetSlot && <MainnetOffCard />}
      {mainnetSlot && (
        <div className="card p-5 sm:p-6">
          <h3 className="display text-2xl">Execute on Base mainnet</h3>
          <p className="mt-1 text-sm text-muted">
            Optional, behind a feature flag. Exact USDC approval, then one Aerodrome swap per leg with amountOutMin from a fresh quote.
          </p>
          <div className="mt-4">{mainnetSlot}</div>
        </div>
      )}
    </section>
  );
}
