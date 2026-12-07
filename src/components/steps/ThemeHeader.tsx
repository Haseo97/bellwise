"use client";

import { m } from "motion/react";
import type { BasketTheme } from "@/config/themes";
import { tokenByAddress } from "@/config/tokens";
import { Monogram } from "../Monogram";

/** Compact selected-theme header; shares layoutId with the picker card (shared-element transition). */
export function ThemeHeader({ theme, onChange }: { theme: BasketTheme; onChange: () => void }) {
  return (
    <m.div layoutId={`theme-card-${theme.id}`} className="card flex flex-wrap items-center gap-x-5 gap-y-3 p-4 sm:p-5">
      <m.span layoutId={`theme-title-${theme.id}`} className="display text-3xl">
        {theme.name}
      </m.span>
      <span className="flex flex-wrap gap-1.5">
        {theme.tokenAddresses.map((a) => (
          <Monogram key={a} ticker={tokenByAddress(a)!.ticker} size="sm" />
        ))}
      </span>
      <button onClick={onChange} className="ml-auto text-sm text-muted underline-offset-4 hover:text-fg hover:underline">
        Change theme
      </button>
    </m.div>
  );
}
