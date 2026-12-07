"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

// One shared clock per interval; components subscribe instead of setting state in effects.
const clocks = new Map<number, { value: Date | null; subs: Set<() => void>; id?: ReturnType<typeof setInterval> }>();

function clock(intervalMs: number) {
  let c = clocks.get(intervalMs);
  if (!c) {
    c = { value: null, subs: new Set() };
    clocks.set(intervalMs, c);
  }
  return c;
}

/** Current time, updated every `intervalMs`. Null during SSR (never read Date while prerendering). */
export function useNow(intervalMs = 1000): Date | null {
  const subscribe = useCallback(
    (cb: () => void) => {
      const c = clock(intervalMs);
      c.subs.add(cb);
      if (!c.id) {
        c.value = new Date();
        c.id = setInterval(() => {
          c.value = new Date();
          c.subs.forEach((s) => s());
        }, intervalMs);
        queueMicrotask(() => c.subs.forEach((s) => s()));
      }
      return () => {
        c.subs.delete(cb);
        if (c.subs.size === 0 && c.id) {
          clearInterval(c.id);
          c.id = undefined;
        }
      };
    },
    [intervalMs],
  );
  const getSnapshot = useCallback(() => clock(intervalMs).value, [intervalMs]);
  return useSyncExternalStore(subscribe, getSnapshot, getNull);
}

const getNull = () => null;

/** Debounce a fast-changing value (slider drags) for heavier math. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
