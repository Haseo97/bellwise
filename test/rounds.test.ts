import { describe, expect, it } from "vitest";
import { openGapFromRounds, previousRoundId } from "@/lib/checks/rounds";

const t = (iso: string) => Date.parse(iso) / 1000;

describe("round history helpers", () => {
  it("walks proxy round ids within a phase", () => {
    const phase = 2n << 64n;
    expect(previousRoundId(phase | 10n)).toBe(phase | 9n);
    expect(previousRoundId(phase | 1n)).toBeNull();
  });

  it("finds the prior close and the first print of the session", () => {
    const rounds = [
      { roundId: 1n, answer: 100, updatedAt: t("2026-12-04T20:10:00Z") },
      { roundId: 2n, answer: 101, updatedAt: t("2026-12-04T20:58:00Z") }, // last before Fri close (21:00Z)
      { roundId: 3n, answer: 99, updatedAt: t("2026-12-07T07:00:00Z") }, // overnight session
      { roundId: 4n, answer: 97, updatedAt: t("2026-12-07T14:31:00Z") }, // first print after Mon open (14:30Z)
      { roundId: 5n, answer: 98, updatedAt: t("2026-12-07T15:00:00Z") },
    ];
    const g = openGapFromRounds(rounds, new Date("2026-12-04T21:00:00Z"), new Date("2026-12-07T14:30:00Z"));
    expect(g.priorClose).toBe(101);
    expect(g.sessionPrint).toBe(97);
    expect(g.complete).toBe(true);
  });

  it("uses the latest value when nothing printed since the open", () => {
    const rounds = [
      { roundId: 2n, answer: 101, updatedAt: t("2026-12-04T20:58:00Z") },
      { roundId: 3n, answer: 99, updatedAt: t("2026-12-07T07:00:00Z") },
    ];
    const g = openGapFromRounds(rounds, new Date("2026-12-04T21:00:00Z"), new Date("2026-12-07T14:30:00Z"));
    expect(g.sessionPrint).toBe(99);
  });

  it("flags incomplete history", () => {
    const g = openGapFromRounds([{ roundId: 3n, answer: 99, updatedAt: t("2026-12-07T07:00:00Z") }], new Date("2026-12-04T21:00:00Z"), null);
    expect(g.priorClose).toBeNull();
    expect(g.complete).toBe(false);
  });
});
