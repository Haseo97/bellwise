"use client";

import { AnimatePresence, m } from "motion/react";
import { useMemo, useState } from "react";
import type { BasketTheme } from "@/config/themes";
import { tokenByAddress } from "@/config/tokens";
import type { CheckSettings } from "@/config/defaults";
import { generateBasket, nothingToBuyReason, type BasketRules } from "@/lib/basket/generate";
import type { Snapshot } from "@/lib/types";
import { Monogram } from "../Monogram";
import { NumberTicker } from "../NumberTicker";
import { useSpring, useVisualTheme } from "../MotionProvider";

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = "%",
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
  hint?: string;
}) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span className="num text-lg">
          {suffix === "$" ? `$${value}` : `${value}${suffix}`}
        </span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Rules({
  theme,
  rules,
  setRules,
  settings,
  setSettings,
  snapshot,
  onNext,
}: {
  theme: BasketTheme;
  rules: BasketRules;
  setRules: (r: BasketRules) => void;
  settings: CheckSettings;
  setSettings: (s: CheckSettings) => void;
  snapshot: Snapshot | null;
  onNext: () => void;
}) {
  const spring = useSpring();
  const vt = useVisualTheme();
  const [advanced, setAdvanced] = useState(false);

  // Weights recompute on every slider tick (cheap, pure); bars animate transform only.
  const basket = useMemo(() => {
    const tokens = theme.tokenAddresses.map((a) => {
      const t = tokenByAddress(a)!;
      const s = snapshot?.tokens.find((x) => x.address === a);
      return {
        address: a,
        ticker: t.ticker,
        priceUsd: s?.quote?.priceUsd ?? s?.oracle?.answer ?? 100,
        decimals: s?.decimals ?? 8,
        multiplier: s?.multiplier ?? 1,
      };
    });
    return generateBasket(tokens, rules);
  }, [theme, rules, snapshot]);

  const nothingToBuy = nothingToBuyReason(basket, rules.minOrderUsd);

  const rows = [
    ...theme.tokenAddresses.map((a) => {
      const leg = basket.legs.find((l) => l.address === a);
      return { key: a, label: tokenByAddress(a)!.ticker, pct: leg ? leg.weightBps / 100 : 0, usd: leg?.usd ?? 0, cash: false };
    }),
    { key: "cash", label: "USDC", pct: basket.cashBps / 100, usd: basket.cashUsd, cash: true },
  ];

  return (
    <section aria-labelledby="rules-h" className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="card p-5 sm:p-6">
        <h2 id="rules-h" data-step-heading tabIndex={-1} className="display text-3xl outline-none">
          Set your rules
        </h2>
        <div className="mt-6 space-y-6">
          <div>
            <label htmlFor="amount" className="text-sm font-medium">
              Amount per buy (USD)
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                id="amount"
                type="number"
                inputMode="decimal"
                min={10}
                max={100000}
                value={rules.amountUsd}
                onChange={(e) => setRules({ ...rules, amountUsd: Math.max(0, Math.min(100000, Number(e.target.value) || 0)) })}
                className="num w-32 rounded-[var(--radius)] border border-line bg-bg-2 px-3 py-2 text-lg"
              />
              {[100, 500, 1000, 5000].map((v) => (
                <button
                  key={v}
                  onClick={() => setRules({ ...rules, amountUsd: v })}
                  className={`num rounded-full border px-3 py-1.5 text-xs ${rules.amountUsd === v ? "border-accent bg-accent-soft" : "border-line"}`}
                >
                  ${v.toLocaleString()}
                </button>
              ))}
            </div>
          </div>
          <Slider
            label="Max per stock"
            value={rules.maxPerStockPct}
            min={5}
            max={100}
            onChange={(v) => setRules({ ...rules, maxPerStockPct: v })}
            hint="No single stock can exceed this share of the order. Anything the cap cannot place stays in cash."
          />
          <Slider
            label="Cash buffer (USDC)"
            value={rules.cashBufferPct}
            min={0}
            max={50}
            onChange={(v) => setRules({ ...rules, cashBufferPct: v })}
            hint="Kept in USDC, never invested."
          />
          <Slider
            label="Minimum order per stock"
            value={rules.minOrderUsd}
            min={0}
            max={100}
            suffix="$"
            onChange={(v) => setRules({ ...rules, minOrderUsd: v })}
            hint="Smaller legs are dropped as dust and kept in cash."
          />

          <button onClick={() => setAdvanced((a) => !a)} className="text-sm text-muted underline-offset-4 hover:underline" aria-expanded={advanced}>
            {advanced ? "Hide" : "Show"} pre-trade check settings
          </button>
          <AnimatePresence initial={false}>
            {advanced && (
              <m.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-5">
                <Slider
                  label="Oracle grace on top of the 24 h heartbeat"
                  suffix=" min"
                  value={settings.oracleGraceMinutes}
                  min={0}
                  max={120}
                  onChange={(v) => setSettings({ ...settings, oracleGraceMinutes: v })}
                  hint="Chainlink stock feeds update on a 0.5% move or every 24 h. A round must also be from the current session."
                />
                <Slider label="Max quote vs reference gap" value={settings.maxGapPct} min={0.1} max={5} step={0.1} onChange={(v) => setSettings({ ...settings, maxGapPct: v })} />
                <Slider label="Open-gap threshold" value={settings.openGapPct} min={0.5} max={10} step={0.5} onChange={(v) => setSettings({ ...settings, openGapPct: v })} />
                <Slider label="Hold after a gapped open" suffix=" min" value={settings.openGapHoldMinutes} min={0} max={120} step={5} onChange={(v) => setSettings({ ...settings, openGapHoldMinutes: v })} />
                <Slider label="Max price impact" value={settings.maxSlippagePct} min={0.05} max={3} step={0.05} onChange={(v) => setSettings({ ...settings, maxSlippagePct: v })} />
                <Slider label="Session safety margin" suffix=" min" value={settings.sessionMarginMinutes} min={0} max={30} onChange={(v) => setSettings({ ...settings, sessionMarginMinutes: v })} />
                <Slider label="Min cash after stress" value={settings.minCashAfterStressPct} min={0} max={30} onChange={(v) => setSettings({ ...settings, minCashAfterStressPct: v })} />
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="card flex flex-col p-5 sm:p-6">
        <div className="flex items-baseline justify-between">
          <h3 className="display text-2xl">Weights</h3>
          <span className="text-xs text-muted">live</span>
        </div>
        <ul className="mt-5 space-y-3.5">
          {rows.map((r, i) => (
            <m.li
              key={r.key}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0, transition: { ...spring, delay: i * vt.stagger } }}
              className="grid grid-cols-[3.5rem_1fr_4.5rem] items-center gap-3 sm:grid-cols-[4rem_1fr_5rem_5rem]"
            >
              {r.cash ? (
                <span className="num inline-flex h-7 items-center justify-center rounded-[var(--radius)] border border-dashed border-line px-1.5 text-[10px] text-muted">
                  USDC
                </span>
              ) : (
                <Monogram ticker={r.label} size="sm" />
              )}
              <span className="relative h-3 overflow-hidden rounded-full bg-bg-2">
                <m.span
                  className={`absolute inset-y-0 left-0 w-full origin-left rounded-full ${r.cash ? "bg-muted/40" : "bg-accent"}`}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: Math.max(0, Math.min(1, r.pct / 100)) }}
                  transition={spring}
                />
              </span>
              <NumberTicker value={r.pct} decimals={2} suffix="%" className="text-right text-sm" />
              <NumberTicker value={r.usd} decimals={2} prefix="$" className="hidden text-right text-sm text-muted sm:block" />
            </m.li>
          ))}
        </ul>
        {nothingToBuy && (
          <p role="status" className="mt-4 rounded-[var(--radius)] border border-accent bg-accent-soft px-3 py-2 text-sm">
            <strong className="font-medium">Nothing to buy.</strong> {nothingToBuy}
          </p>
        )}
        <AnimatePresence>
          {basket.notes
            .filter((n) => n.kind === "cap-remainder" || n.kind === "dust")
            .map((n) => (
              <m.p
                key={n.message}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-4 rounded-[var(--radius)] bg-accent-soft px-3 py-2 text-sm"
              >
                {n.message}
              </m.p>
            ))}
        </AnimatePresence>
        <div className="mt-auto pt-6">
          <m.button
            whileTap={{ scale: 0.97 }}
            onClick={onNext}
            className="w-full rounded-[var(--radius)] bg-fg px-5 py-3.5 font-medium text-bg sm:w-auto"
          >
            Preview with live checks →
          </m.button>
        </div>
      </div>
    </section>
  );
}
