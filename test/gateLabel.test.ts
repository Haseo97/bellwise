import { describe, expect, it } from "vitest";
import { gateReasonLabel, type AttestedSession } from "@/lib/market/gateLabel";

// 2026-12-08 is a Tuesday (EST, UTC-5): session 14:30–21:00 UTC.
const TUE: AttestedSession = { openTs: Date.parse("2026-12-08T14:30:00Z"), closeTs: Date.parse("2026-12-08T21:00:00Z") };
// 2026-12-24 Christmas Eve, early close 13:00 ET = 18:00 UTC.
const XMAS_EVE: AttestedSession = { openTs: Date.parse("2026-12-24T14:30:00Z"), closeTs: Date.parse("2026-12-24T18:00:00Z") };
const M = { openMarginSec: 300, closeMarginSec: 300 };
const at = (iso: string) => Date.parse(iso);

describe("gateReasonLabel", () => {
  it("attested session today, before open", () => {
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-08T13:00:00Z"), session: TUE, ...M })).toBe("Session not started · opens 09:30 ET");
  });
  it("before open, early UTC hours (session keyed by UTC day still resolves to today's ET session)", () => {
    // 2026-12-08 04:00 ET = 09:00 UTC, same UTC day.
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-08T09:00:00Z"), session: TUE, ...M })).toBe("Session not started · opens 09:30 ET");
  });
  it("inside the open margin", () => {
    expect(gateReasonLabel({ reason: "BeforeOpenMargin", now: at("2026-12-08T14:32:00Z"), session: TUE, ...M })).toBe("Opening margin · live from 09:35 ET");
  });
  it("live", () => {
    expect(gateReasonLabel({ reason: "Live", now: at("2026-12-08T16:00:00Z"), session: TUE, ...M })).toBe("Live");
  });
  it("inside the close margin", () => {
    expect(gateReasonLabel({ reason: "AfterCloseMargin", now: at("2026-12-08T20:57:00Z"), session: TUE, ...M })).toBe(
      "Closing margin · window closed at 15:55 ET",
    );
  });
  it("after close (same UTC day)", () => {
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-08T22:00:00Z"), session: TUE, ...M })).toBe(
      "Session ended · next session Wed 9 Dec 09:30 ET",
    );
  });
  it("after close, after UTC midnight (next UTC day not attested yet)", () => {
    // Tue 20:00 ET = Wed 01:00 UTC.
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-09T01:00:00Z"), session: null, ...M })).toBe(
      "Session ended · next session Wed 9 Dec 09:30 ET",
    );
  });
  it("Friday after close → next session Monday", () => {
    const fri = { openTs: at("2026-12-11T14:30:00Z"), closeTs: at("2026-12-11T21:00:00Z") };
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-11T21:30:00Z"), session: fri, ...M })).toBe(
      "Session ended · next session Mon 14 Dec 09:30 ET",
    );
  });
  it("weekend", () => {
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-12T16:00:00Z"), session: null, ...M })).toBe("No session today (market holiday/weekend)");
  });
  it("holiday (Christmas)", () => {
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-25T16:00:00Z"), session: null, ...M })).toBe("No session today (market holiday/weekend)");
  });
  it("early close: close margin ends the window at 12:55 ET, then session ended", () => {
    expect(gateReasonLabel({ reason: "AfterCloseMargin", now: at("2026-12-24T17:57:00Z"), session: XMAS_EVE, ...M })).toBe(
      "Closing margin · window closed at 12:55 ET",
    );
    expect(gateReasonLabel({ reason: "NoSession", now: at("2026-12-24T18:30:00Z"), session: XMAS_EVE, ...M })).toBe(
      "Session ended · next session Mon 28 Dec 09:30 ET",
    );
  });
  it("other reasons keep a plain label", () => {
    expect(gateReasonLabel({ reason: "FeedNotThisSession", now: 0, session: null, ...M })).toBe("No feed update since the open");
    expect(gateReasonLabel({ reason: "CorporateActionPending", now: 0, session: null, ...M })).toBe("Corporate action pending");
  });
});
