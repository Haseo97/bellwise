import { describe, expect, it } from "vitest";
import { logWindows } from "@/lib/server/logWindows";

describe("onchain log scan windows", () => {
  it("covers every block from head down to the deploy block, newest first, no gaps or overlaps", () => {
    const head = 69_397_974n;
    const floor = 68_740_967n; // > 600k blocks: the old 60-window scan stopped before run 1
    const w = logWindows(head, floor, 9_999n, 400);
    expect(w[0]).toEqual([head - 9_999n, head]);
    expect(w[w.length - 1][0]).toBe(floor);
    for (let i = 1; i < w.length; i++) expect(w[i][1]).toBe(w[i - 1][0] - 1n);
    expect(w.reduce((a, [f, t]) => a + (t - f + 1n), 0n)).toBe(head - floor + 1n);
    expect(w.length).toBe(66);
  });
  it("respects the window cap", () => {
    expect(logWindows(1_000_000n, 0n, 9_999n, 3)).toHaveLength(3);
  });
});
