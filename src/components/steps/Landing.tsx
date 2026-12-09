"use client";

import { m } from "motion/react";
import type { ReactNode } from "react";
import { MarketPill } from "../MarketPill";
import Link from "next/link";
import { REPO_URL } from "@/config/source";
import { getExecutionWindow } from "@/lib/market/session";
import { useNow } from "../hooks";

const FEEDS_DOC = "https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks";

/** Market closed / session live / corporate action: which state applies right now (same helper as the pill and keeper). */
function ThesisStrip() {
  const now = useNow(15_000);
  const w = now ? getExecutionWindow(now) : null;
  const live = w?.phase === "open";
  // Opening/closing margins: the market is open but Bellwise is still waiting (5 min at each end).
  const margin = w?.phase === "opening-margin" || w?.phase === "closing-margin";
  const items = [
    { k: "closed", t: "Market closed", d: "Feed frozen, DEX drifts → Bellwise holds.", on: w?.phase === "closed", tone: "bg-bad" },
    { k: "live", t: "Session live", d: "Feed updating, quote ≈ reference → Bellwise executes.", on: live || margin, tone: margin ? "bg-pending" : "bg-good" },
    { k: "ca", t: "Corporate action pending", d: "Multiplier about to change → Bellwise skips that token.", on: false, tone: "bg-accent" },
  ];
  return (
    <ul className="mt-6 grid gap-2 sm:grid-cols-3" aria-label="When Bellwise executes">
      {items.map((x) => (
        <li key={x.k} className={`card flex items-start gap-3 p-4 ${x.on ? "" : "opacity-75"}`}>
          <span className="relative mt-1.5 inline-flex h-3 w-3 shrink-0 items-center justify-center" aria-hidden>
            {x.on && x.k === "live" && live && <span className="breathe" />}
            <span className={`relative h-2.5 w-2.5 rounded-full ${x.on ? x.tone : "bg-pending"}`} />
          </span>
          <span className="text-sm">
            <span className="font-medium">{x.t}</span>
            {x.on && (
              <span className="num ml-1.5 rounded bg-bg-2 px-1 py-0.5 text-[10px] tracking-wider">{x.k === "live" && margin ? "MARGIN" : "NOW"}</span>
            )}
            <span className="block text-muted">{x.d}</span>
            {x.k === "ca" && <span className="mt-1 block text-xs text-muted">Checked per token on every run.</span>}
            {x.on && w && <span className="num mt-1 block text-xs text-muted">{w.headline}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
import { useSpring, useVisualTheme } from "../MotionProvider";

export function Landing({ onStart, history }: { onStart: () => void; history?: ReactNode }) {
  const spring = useSpring();
  const vt = useVisualTheme();
  const item = (i: number) => ({ initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0, transition: { ...spring, delay: 0.05 + i * vt.stagger * 1.5 } } });

  return (
    <section className="pt-6 sm:pt-12">
      <m.div {...item(0)}>
        <MarketPill />
      </m.div>
      <m.h1 {...item(1)} data-step-heading tabIndex={-1} className="display mt-8 outline-none max-w-4xl text-[2.9rem] sm:text-7xl lg:text-8xl">
        Stock baskets that only buy while the US market is open.
      </m.h1>
      <m.p {...item(2)} className="display mt-6 max-w-3xl text-2xl sm:text-3xl">
        Buys only while the reference price is live.
      </m.p>
      <m.p {...item(2)} className="mt-3 max-w-2xl text-lg text-muted">
        When the US market is closed, Chainlink stock feeds hold their last value while DEX prices can drift away from it. Bellwise
        waits for a live reference, and a quote that matches it, before it executes.{" "}
        <a href={FEEDS_DOC} target="_blank" rel="noreferrer" className="text-base whitespace-nowrap underline underline-offset-4 hover:text-fg">
          How the feeds behave ↗
        </a>
      </m.p>
      <m.div {...item(3)}>
        <ThesisStrip />
      </m.div>
      <m.div {...item(3)} className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <m.button
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.97 }}
          onClick={onStart}
          className="min-h-11 shrink-0 whitespace-nowrap rounded-[var(--radius)] bg-fg px-6 py-4 text-base font-medium text-bg sm:px-5 lg:px-6"
        >
          Build a basket →
        </m.button>
        <span className="text-sm text-muted">
          No wallet needed to simulate ·{" "}
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
            open source on GitHub ↗
          </a>{" "}
          ·{" "}
          <Link href="/gate" className="underline underline-offset-4 hover:text-fg">
            for builders: MarketSessionGate →
          </Link>
        </span>
      </m.div>

      <div className="mt-16 grid gap-4 sm:grid-cols-3">
        {[
          ["Market-hours gate", "Executes only 09:30–16:00 ET on NYSE trading days, never in the first or last 5 minutes. Holidays and early closes built in."],
          ["Gap + stress checks", "DEX quote vs oracle reference, open-gap hold, price impact, and shock scenarios on the basket before anything runs."],
          ["Multiplier-aware", "One token is not one share. Weights and units use the onchain multiplier; tokens with a pending corporate action are skipped."],
        ].map(([t, d], i) => (
          <m.div key={t} {...item(4 + i)} className="card p-5">
            <div className="num text-xs text-muted">0{i + 1}</div>
            <h2 className="display mt-2 text-2xl">{t}</h2>
            <p className="mt-2 text-sm text-muted">{d}</p>
          </m.div>
        ))}
      </div>
      {history && <m.div {...item(7)} className="mt-4">{history}</m.div>}
    </section>
  );
}
