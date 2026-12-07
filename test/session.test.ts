import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { gateSessionAttestations, getExecutionWindow, isUsMarketOpen, mostRecentSessionOpen, nextEligibleRun, nextSessionAfter, onchainSessionWindows, sessionForDate } from "@/lib/market/session";
import { NYSE_EARLY_CLOSES, NYSE_HOLIDAYS } from "@/lib/market/nyseCalendar";

/** Build a Date from New York wall-clock time. */
const ny = (iso: string) => DateTime.fromISO(iso, { zone: "America/New_York" }).toJSDate();
const noMargin = { marginMinutes: 0 };

describe("NYSE holidays 2026–2027 (one test per date)", () => {
  for (const [date, name] of Object.entries(NYSE_HOLIDAYS)) {
    it(`${date} ${name} is closed all day`, () => {
      expect(sessionForDate(date)).toBeNull();
      const s = isUsMarketOpen(ny(`${date}T11:00`), noMargin);
      expect(s.open).toBe(false);
      expect(s.reason).toBe("holiday");
      expect(s.detail).toContain(name);
      // next open must be a later, real session at 09:30 NY
      expect(s.nextOpen).not.toBeNull();
      const next = DateTime.fromJSDate(s.nextOpen!, { zone: "America/New_York" });
      expect(next.toFormat("HH:mm")).toBe("09:30");
      expect(next.toISODate()! > date).toBe(true);
    });
  }

  it("has exactly 10 holidays per year", () => {
    const years = Object.keys(NYSE_HOLIDAYS).map((d) => d.slice(0, 4));
    expect(years.filter((y) => y === "2026")).toHaveLength(10);
    expect(years.filter((y) => y === "2027")).toHaveLength(10);
  });

  it("every holiday is a weekday", () => {
    for (const d of Object.keys(NYSE_HOLIDAYS)) {
      expect(DateTime.fromISO(d).weekday).toBeLessThanOrEqual(5);
    }
  });
});

describe("NYSE early closes (13:00 ET), one test per date", () => {
  for (const [date, name] of Object.entries(NYSE_EARLY_CLOSES)) {
    it(`${date} ${name} closes at 13:00`, () => {
      const s = sessionForDate(date)!;
      expect(s.earlyClose).toBe(true);
      expect(isUsMarketOpen(ny(`${date}T12:59`), noMargin).open).toBe(true);
      const after = isUsMarketOpen(ny(`${date}T13:00`), noMargin);
      expect(after.open).toBe(false);
      expect(after.reason).toBe("after-close");
      expect(isUsMarketOpen(ny(`${date}T14:00`), noMargin).open).toBe(false);
    });
  }
});

describe("regular session boundaries", () => {
  it("opens at 09:30 and closes at 16:00 New York time", () => {
    expect(isUsMarketOpen(ny("2026-12-07T09:29:59"), noMargin).reason).toBe("pre-open");
    expect(isUsMarketOpen(ny("2026-12-07T09:30"), noMargin).open).toBe(true);
    expect(isUsMarketOpen(ny("2026-12-07T15:59:59"), noMargin).open).toBe(true);
    expect(isUsMarketOpen(ny("2026-12-07T16:00"), noMargin).reason).toBe("after-close");
  });

  it("weekends are closed and nextOpen is Monday 09:30 + margin", () => {
    const s = isUsMarketOpen(ny("2026-12-05T12:00")); // Saturday
    expect(s.reason).toBe("weekend");
    expect(DateTime.fromJSDate(s.nextOpen!, { zone: "America/New_York" }).toISO()).toContain("2026-12-07T09:35");
  });

  it("applies the 5-minute safety margin by default", () => {
    expect(isUsMarketOpen(ny("2026-12-07T09:32")).reason).toBe("opening-margin");
    expect(isUsMarketOpen(ny("2026-12-07T09:32")).sessionOpen).toBe(true);
    expect(isUsMarketOpen(ny("2026-12-07T09:35")).open).toBe(true);
    expect(isUsMarketOpen(ny("2026-12-07T15:54:59")).open).toBe(true);
    const late = isUsMarketOpen(ny("2026-12-07T15:56"));
    expect(late.reason).toBe("closing-margin");
    expect(DateTime.fromJSDate(late.nextOpen!, { zone: "America/New_York" }).toISO()).toContain("2026-12-08T09:35");
  });

  it("margin is configurable", () => {
    expect(isUsMarketOpen(ny("2026-12-07T09:40"), { marginMinutes: 15 }).open).toBe(false);
    expect(isUsMarketOpen(ny("2026-12-07T09:45"), { marginMinutes: 15 }).open).toBe(true);
  });

  it("after close on Friday points to Monday", () => {
    const s = isUsMarketOpen(ny("2026-12-11T17:00"));
    expect(DateTime.fromJSDate(s.nextOpen!, { zone: "America/New_York" }).toISODate()).toBe("2026-12-14");
  });

  it("skips holiday + weekend: Thanksgiving Wednesday evening -> Friday early session", () => {
    const s = isUsMarketOpen(ny("2026-11-25T18:00"));
    const nextOpen = DateTime.fromJSDate(s.nextOpen!, { zone: "America/New_York" });
    const nextClose = DateTime.fromJSDate(s.nextClose!, { zone: "America/New_York" });
    expect(nextOpen.toISO()).toContain("2026-11-27T09:35");
    expect(nextClose.toISO()).toContain("2026-11-27T12:55");
  });

  it("Christmas 2026: Dec 24 early close, Dec 25 holiday, next open Mon Dec 28", () => {
    const s = isUsMarketOpen(ny("2026-12-24T13:30"));
    expect(DateTime.fromJSDate(s.nextOpen!, { zone: "America/New_York" }).toISODate()).toBe("2026-12-28");
  });
});

describe("DST safety (no hardcoded UTC offsets)", () => {
  it("open is 14:30 UTC in winter (EST) and 13:30 UTC in summer (EDT)", () => {
    expect(sessionForDate("2026-12-07")!.open.toISOString()).toBe("2026-12-07T14:30:00.000Z");
    expect(sessionForDate("2026-07-07")!.open.toISOString()).toBe("2026-07-07T13:30:00.000Z");
  });

  it("handles the Monday after spring-forward 2026 (Mar 8) and 2027 (Mar 14)", () => {
    expect(sessionForDate("2026-03-09")!.open.toISOString()).toBe("2026-03-09T13:30:00.000Z");
    expect(sessionForDate("2026-03-06")!.open.toISOString()).toBe("2026-03-06T14:30:00.000Z");
    expect(sessionForDate("2027-03-15")!.open.toISOString()).toBe("2027-03-15T13:30:00.000Z");
  });

  it("handles the Monday after fall-back 2026 (Nov 1) and 2027 (Nov 7)", () => {
    expect(sessionForDate("2026-10-30")!.close.toISOString()).toBe("2026-10-30T20:00:00.000Z");
    expect(sessionForDate("2026-11-02")!.close.toISOString()).toBe("2026-11-02T21:00:00.000Z");
    expect(sessionForDate("2027-11-08")!.close.toISOString()).toBe("2027-11-08T21:00:00.000Z");
  });

  it("is open at 14:00 UTC in July but closed at 14:00 UTC in December", () => {
    expect(isUsMarketOpen(new Date("2026-07-07T14:00:00Z")).open).toBe(true);
    expect(isUsMarketOpen(new Date("2026-12-07T14:00:00Z")).open).toBe(false);
  });
});

describe("calendar coverage", () => {
  it("blocks execution outside the loaded calendar years", () => {
    const s = isUsMarketOpen(ny("2028-03-01T11:00"));
    expect(s.open).toBe(false);
    expect(s.reason).toBe("outside-calendar");
  });

  it("nextSessionAfter finds the next session", () => {
    expect(nextSessionAfter(ny("2027-12-23T17:00"))!.date).toBe("2027-12-27");
  });
});

describe("onchain session windows", () => {
  it("encodes execution windows as UTC-day seconds, holidays as 0/0", () => {
    const w = onchainSessionWindows(ny("2026-12-24T00:00"), 5, 5);
    const byDate = Object.fromEntries(w.map((x) => [x.date, x]));
    // Dec 24 early close: 09:35–12:55 EST = 14:35–17:55 UTC
    expect(byDate["2026-12-24"].openSec).toBe(14 * 3600 + 35 * 60);
    expect(byDate["2026-12-24"].closeSec).toBe(17 * 3600 + 55 * 60);
    expect(byDate["2026-12-25"]).toMatchObject({ openSec: 0, closeSec: 0 });
    expect(byDate["2026-12-26"]).toMatchObject({ openSec: 0, closeSec: 0 });
    expect(byDate["2026-12-28"].closeSec).toBe(20 * 3600 + 55 * 60);
    const d = byDate["2026-12-28"];
    expect(new Date(d.utcDay * 86400_000).toISOString().slice(0, 10)).toBe("2026-12-28");
  });
});

describe("getExecutionWindow (single source of truth for labels)", () => {
  const et = (d: Date | null) => (d ? DateTime.fromJSDate(d, { zone: "America/New_York" }).toFormat("yyyy-MM-dd HH:mm") : null);

  it("before the open: real open time + first execution window", () => {
    const w = getExecutionWindow(ny("2026-12-07T08:52"));
    expect(w.phase).toBe("closed");
    expect(w.headline).toBe("Opens 09:30 ET · in 38m");
    expect(w.subline).toBe("First execution window 09:35 ET");
    expect(et(w.windowStart)).toBe("2026-12-07 09:35");
  });

  it("inside the opening margin", () => {
    const w = getExecutionWindow(ny("2026-12-07T09:32"));
    expect(w.phase).toBe("opening-margin");
    expect(w.headline).toBe("Open · execution window starts in 3m");
  });

  it("open: closes in Xh Ym (real close)", () => {
    const w = getExecutionWindow(ny("2026-12-07T12:55"));
    expect(w.phase).toBe("open");
    expect(w.headline).toBe("US market open · closes in 3h 05m");
    expect(w.subline).toBe("Execution window until 15:55 ET");
  });

  it("inside the closing margin", () => {
    const w = getExecutionWindow(ny("2026-12-07T15:57"));
    expect(w.phase).toBe("closing-margin");
    expect(w.headline).toBe("Open · execution window closed (final 5 min)");
    expect(w.subline).toBe("Next execution window Tue 8 Dec, 09:35 ET");
  });

  it("13:00 early close (Black Friday 2026)", () => {
    const w = getExecutionWindow(ny("2026-11-27T12:00"));
    expect(w.headline).toBe("US market open · closes in 1h 00m");
    expect(w.subline).toBe("Execution window until 12:55 ET (early close 13:00 ET)");
    expect(getExecutionWindow(ny("2026-11-27T12:56")).phase).toBe("closing-margin");
  });

  it("holiday (Christmas 2026) points to the next session", () => {
    const w = getExecutionWindow(ny("2026-12-25T10:00"));
    expect(w.phase).toBe("closed");
    expect(w.headline).toBe("Opens Mon 28 Dec, 09:30 ET · in 2d 23h");
    expect(w.subline).toBe("First execution window 09:35 ET");
  });

  it("DST switch: Monday after spring-forward and after fall-back", () => {
    expect(getExecutionWindow(ny("2026-03-09T09:00")).marketOpen!.toISOString()).toBe("2026-03-09T13:30:00.000Z");
    expect(getExecutionWindow(ny("2026-11-02T09:00")).marketOpen!.toISOString()).toBe("2026-11-02T14:30:00.000Z");
    // Fri 16:30 EST -> Mon 09:30 EDT is 65 h on the wall clock but only 64 h of real time (clocks spring forward)
    expect(getExecutionWindow(ny("2026-03-06T16:30")).headline).toBe("Opens Mon 9 Mar, 09:30 ET · in 2d 16h");
  });
});

describe("nextEligibleRun (cadence due AND inside the execution window)", () => {
  const et = (d: Date | null) => (d ? DateTime.fromJSDate(d, { zone: "America/New_York" }).toFormat("ccc d LLL HH:mm") : null);
  it("due now during the window runs now", () => {
    const now = ny("2026-12-07T11:00");
    expect(nextEligibleRun(now, now)).toEqual(now);
  });
  it("due tonight waits for the next 09:35 ET window", () => {
    expect(et(nextEligibleRun(ny("2026-12-07T20:00"), ny("2026-12-07T11:00")))).toBe("Tue 8 Dec 09:35");
  });
  it("due on a holiday skips to the next session", () => {
    expect(et(nextEligibleRun(ny("2026-12-25T00:00"), ny("2026-12-20T11:00")))).toBe("Mon 28 Dec 09:35");
  });
  it("due during the closing margin of an early-close day goes to the next session", () => {
    expect(et(nextEligibleRun(ny("2026-12-24T12:58"), ny("2026-12-24T12:58")))).toBe("Mon 28 Dec 09:35");
  });
});

describe("mostRecentSessionOpen", () => {
  it("is today's open once it has passed, otherwise the previous session's", () => {
    expect(mostRecentSessionOpen(ny("2026-12-07T13:00"))!.toISOString()).toBe("2026-12-07T14:30:00.000Z");
    expect(mostRecentSessionOpen(ny("2026-12-07T08:00"))!.toISOString()).toBe("2026-12-04T14:30:00.000Z");
    expect(mostRecentSessionOpen(ny("2026-12-26T12:00"))!.toISOString()).toBe("2026-12-24T14:30:00.000Z");
  });
  it("onchain windows carry the real market open for the frozen-feed rule", () => {
    const w = onchainSessionWindows(ny("2026-12-07T00:00"), 1, 5)[0];
    expect(w.marketOpenSec).toBe(14 * 3600 + 30 * 60);
    expect(w.openSec).toBe(14 * 3600 + 35 * 60);
  });
});

describe("MarketSessionGate attestations", () => {
  it("omits holidays/weekends, keeps early closes, uses real open/close timestamps", () => {
    const a = gateSessionAttestations(ny("2026-12-23T00:00"), 7); // Wed 23 .. Tue 29 Dec
    expect(a.map((x) => x.date)).toEqual([20261223, 20261224, 20261228, 20261229]);
    expect(new Date(a[0].openTs * 1000).toISOString()).toBe("2026-12-23T14:30:00.000Z");
    expect(new Date(a[1].closeTs * 1000).toISOString()).toBe("2026-12-24T18:00:00.000Z"); // 13:00 ET early close
  });
  it("is DST-aware", () => {
    const [jul] = gateSessionAttestations(ny("2026-07-07T00:00"), 1);
    expect(new Date(jul.openTs * 1000).toISOString()).toBe("2026-07-07T13:30:00.000Z");
  });
});
