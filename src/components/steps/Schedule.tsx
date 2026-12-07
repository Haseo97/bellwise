"use client";

import { m } from "motion/react";
import { useState, type ReactNode } from "react";
import { DateTime } from "luxon";
import type { BasketTheme } from "@/config/themes";
import type { BasketRules } from "@/lib/basket/generate";
import { getExecutionWindow, nextEligibleRun } from "@/lib/market/session";
import type { Cadence } from "@/lib/client/store";
import { useSpring } from "../MotionProvider";

export function Schedule({
  theme,
  rules,
  marginMinutes,
  onCreateSimulated,
  onchainSlot,
}: {
  theme: BasketTheme;
  rules: BasketRules;
  marginMinutes: number;
  onCreateSimulated: (cadence: Cadence) => void;
  onchainSlot: (cadence: Cadence) => ReactNode;
}) {
  const spring = useSpring();
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const [mode, setMode] = useState<"simulate" | "sepolia">("simulate");
  const [now] = useState(() => new Date());
  const status = getExecutionWindow(now, marginMinutes);
  const firstRun = nextEligibleRun(now, now, marginMinutes);

  return (
    <section aria-labelledby="sched-h" className="grid gap-6 lg:grid-cols-2">
      <div className="card p-5 sm:p-6">
        <h2 id="sched-h" data-step-heading tabIndex={-1} className="outline-none display text-3xl">
          Schedule recurring buys
        </h2>
        <p className="mt-2 text-sm text-muted">
          ${rules.amountUsd.toLocaleString()} into <strong className="text-fg">{theme.name}</strong> per run. Runs execute only during the
          regular US session (09:30–16:00 ET, NYSE holidays and early closes respected, {marginMinutes} min margin) and only after every
          pre-trade check passes. Otherwise the run is skipped and logged with the reason.
        </p>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium">Cadence</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {(["daily", "weekly", "monthly"] as Cadence[]).map((c) => (
              <label
                key={c}
                className={`relative isolate cursor-pointer rounded-[var(--radius)] border px-3 py-2.5 text-center text-sm capitalize ${cadence === c ? "border-accent" : "border-line"}`}
              >
                <input type="radio" name="cadence" value={c} checked={cadence === c} onChange={() => setCadence(c)} className="sr-only" />
                {cadence === c && <m.span layoutId="cadence-pill" className="absolute inset-0 -z-10 rounded-[var(--radius)] bg-accent-soft" transition={spring} />}
                {c}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium">Where the schedule lives</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {[
              { id: "simulate" as const, t: "Simulate", d: "In this browser. No wallet, no funds. Receipts labelled SIMULATED." },
              { id: "sepolia" as const, t: "Onchain · Base Sepolia", d: "BasketScheduler testnet contract. Keeper executes; paper ledger, no funds." },
            ].map((o) => (
              <label key={o.id} className={`relative isolate cursor-pointer rounded-[var(--radius)] border p-3 text-sm ${mode === o.id ? "border-accent" : "border-line"}`}>
                <input type="radio" name="mode" checked={mode === o.id} onChange={() => setMode(o.id)} className="sr-only" />
                {mode === o.id && <m.span layoutId="mode-pill" className="absolute inset-0 -z-10 rounded-[var(--radius)] bg-accent-soft" transition={spring} />}
                <span className="block font-medium">{o.t}</span>
                <span className="mt-1 block text-xs text-muted">{o.d}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <p className="mt-6 text-sm">
          Next eligible run:{" "}
          <span className="num">{firstRun ? DateTime.fromJSDate(firstRun, { zone: "America/New_York" }).toFormat("ccc d LLL, HH:mm 'ET'") : "—"}</span>
          <span className="block text-xs text-muted">
            {status.open ? "Execution window is open now." : `${status.headline}. ${status.subline}.`} First run happens at the first keeper check
            inside the window where every pre-trade check passes.
          </span>
        </p>

        {mode === "simulate" ? (
          <m.button whileTap={{ scale: 0.97 }} onClick={() => onCreateSimulated(cadence)} className="mt-6 w-full rounded-[var(--radius)] bg-fg px-5 py-3.5 font-medium text-bg sm:w-auto">
            Create simulated schedule
          </m.button>
        ) : (
          <div className="mt-6">{onchainSlot(cadence)}</div>
        )}
      </div>

      <div className="card p-5 text-sm sm:p-6">
        <h3 className="display text-2xl">How a run is decided</h3>
        <ol className="mt-4 space-y-3">
          {[
            ["Cadence due", "Daily, weekly or monthly since the last executed run."],
            ["US session open", "NYSE calendar (holidays, 13:00 early closes, DST-safe) with a safety margin at open and close."],
            [
              "Oracle fresh, not paused",
              "Chainlink stock feeds update on a 0.5% move or a 24 h heartbeat: last round within 24 h + grace AND from the current session (never a value frozen since the previous day). Cross-checked against Coinbase's nav_price.",
            ],
            ["Quote ≈ reference", "Execution quote within the gap limit of the oracle reference price."],
            ["Open gap settled", "If the stock gapped at the open, wait N minutes."],
            ["Stress + impact", "Cash buffer holds under shocks; quoted price impact under max slippage."],
            ["No pending corporate action", "Skip tokens with a multiplier change within 24 h or an active announcement."],
          ].map(([t, d], i) => (
            <li key={t} className="grid grid-cols-[1.75rem_1fr] gap-2">
              <span className="num text-muted">{String(i + 1).padStart(2, "0")}</span>
              <span>
                <span className="font-medium">{t}.</span> <span className="text-muted">{d}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
