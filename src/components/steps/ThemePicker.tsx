"use client";

import { m } from "motion/react";
import { THEMES } from "@/config/themes";
import { tokenByAddress } from "@/config/tokens";
import { Monogram } from "../Monogram";
import { useSpring, useVisualTheme } from "../MotionProvider";

export function ThemePicker({ onPick }: { onPick: (id: string) => void }) {
  const spring = useSpring();
  const vt = useVisualTheme();
  return (
    <section aria-labelledby="themes-h">
      <h2 id="themes-h" data-step-heading tabIndex={-1} className="outline-none display text-4xl sm:text-5xl">
        Pick a basket theme
      </h2>
      <p className="mt-3 max-w-xl text-muted">
        Themes are descriptive groupings of tokenized stocks, not recommendations. You set the rules next.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {THEMES.map((t, i) => (
          <m.button
            key={t.id}
            layoutId={`theme-card-${t.id}`}
            onClick={() => onPick(t.id)}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0, transition: { ...spring, delay: i * vt.stagger } }}
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.985 }}
            className="card group flex flex-col items-start gap-4 p-5 text-left sm:p-6"
          >
            <m.span layoutId={`theme-title-${t.id}`} className="display text-3xl">
              {t.name}
            </m.span>
            <span className="text-sm text-muted">{t.description}</span>
            <span className="flex flex-wrap gap-1.5">
              {t.tokenAddresses.map((a) => {
                const tk = tokenByAddress(a)!;
                return <Monogram key={a} ticker={tk.ticker} size="sm" />;
              })}
            </span>
            <span className="mt-auto flex w-full items-center justify-between text-xs text-muted">
              <span>{t.tokenAddresses.length} stocks · capped equal weight</span>
              <span className="text-accent transition-transform group-hover:translate-x-1" aria-hidden>
                →
              </span>
            </span>
          </m.button>
        ))}
      </div>
    </section>
  );
}
