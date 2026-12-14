import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { groupLogRows, historicalDetail } from "@/lib/logGroups";
import { shouldReportClosedSkip } from "@/lib/market/session";

const ev = (name: string, at: number, id = "1") => ({ name, id, at });

describe("keeper log grouping", () => {
  it("collapses consecutive skips of the same schedule, keeps executions and leg fills out", () => {
    const rows = groupLogRows([
      ev("ExecutionSkipped", 50),
      ev("ExecutionSkipped", 40),
      ev("ExecutionSkipped", 30),
      ev("LegFilled", 20),
      ev("BasketExecuted", 20),
      ev("ExecutionSkipped", 10),
      ev("ExecutionSkipped", 5, "2"),
    ]);
    expect(rows.map((r) => [r.event.name, r.count, r.firstAt, r.event.at])).toEqual([
      ["ExecutionSkipped", 3, 30, 50],
      ["BasketExecuted", 1, 20, 20],
      ["ExecutionSkipped", 1, 10, 10],
      ["ExecutionSkipped", 1, 5, 5],
    ]);
  });
});

describe("closed-market skip reports", () => {
  const ny = (iso: string) => DateTime.fromISO(iso, { zone: "America/New_York" }).toJSDate();
  const sec = (d: Date) => Math.floor(d.getTime() / 1000);
  it("reports once per closed period (weekend example)", () => {
    const sat = ny("2026-12-12T10:00");
    expect(shouldReportClosedSkip(0, sat)).toBe(true);
    expect(shouldReportClosedSkip(sec(ny("2026-12-11T15:00")), sat)).toBe(true); // last report before Friday's close
    expect(shouldReportClosedSkip(sec(ny("2026-12-11T16:30")), sat)).toBe(false); // already reported after the close
    expect(shouldReportClosedSkip(sec(ny("2026-12-11T16:30")), ny("2026-12-14T08:00"))).toBe(false); // still the same weekend
  });
  it("a new overnight period allows one new report", () => {
    expect(shouldReportClosedSkip(sec(ny("2026-12-11T16:30")), ny("2026-12-14T17:00"))).toBe(true); // after Monday's close
  });
});

describe("historical skip detail", () => {
  it("drops the prefix and the countdown that was only true at report time", () => {
    expect(
      historicalDetail("Off-chain check: US market has not opened yet today. Opens 09:30 ET · in 4h 47m. First execution window 09:35 ET."),
    ).toBe("US market has not opened yet today. Opens 09:30 ET. First execution window 09:35 ET.");
    expect(historicalDetail("Off-chain check: Market closed. Opens Mon 09:30 ET · in 52m.")).toBe("Market closed. Opens Mon 09:30 ET.");
    expect(historicalDetail("NothingToBuy: all legs below minimum")).toBe("NothingToBuy: all legs below minimum");
  });
});
