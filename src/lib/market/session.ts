import { DateTime } from "luxon";
import { NYSE_CALENDAR_YEARS, NYSE_EARLY_CLOSES, NYSE_HOLIDAYS } from "./nyseCalendar";

export const NY_TZ = "America/New_York";

export interface SessionWindow {
  /** ISO date (America/New_York) of the session. */
  date: string;
  open: Date;
  close: Date;
  earlyClose: boolean;
}

export type MarketReason =
  | "open"
  | "weekend"
  | "holiday"
  | "pre-open"
  | "after-close"
  | "opening-margin"
  | "closing-margin"
  | "outside-calendar";

export interface MarketStatus {
  /** True only if executions are allowed right now (session open AND outside the safety margins). */
  open: boolean;
  /** True if the regular session is open, ignoring safety margins. */
  sessionOpen: boolean;
  reason: MarketReason;
  /** Human-readable explanation. */
  detail: string;
  /** Next time executions become allowed (session open + margin). */
  nextOpen: Date | null;
  /** When the current/next execution window closes (session close - margin). */
  nextClose: Date | null;
  session: SessionWindow | null;
}

export interface MarketOptions {
  /** No execution in the first/last N minutes of the session. Default 5. */
  marginMinutes?: number;
}

function isoDate(dt: DateTime): string {
  return dt.toISODate()!;
}

function calendarCovers(dt: DateTime): boolean {
  return (NYSE_CALENDAR_YEARS as readonly number[]).includes(dt.year);
}

/** Returns the regular session for a New York calendar date, or null if the market is closed that day. */
export function sessionForDate(isoNyDate: string): SessionWindow | null {
  const day = DateTime.fromISO(isoNyDate, { zone: NY_TZ });
  if (!day.isValid) throw new Error(`Invalid date ${isoNyDate}`);
  if (day.weekday > 5) return null;
  if (NYSE_HOLIDAYS[isoNyDate]) return null;
  const earlyClose = Boolean(NYSE_EARLY_CLOSES[isoNyDate]);
  const open = day.set({ hour: 9, minute: 30, second: 0, millisecond: 0 });
  const close = day.set({ hour: earlyClose ? 13 : 16, minute: 0, second: 0, millisecond: 0 });
  return { date: isoNyDate, open: open.toJSDate(), close: close.toJSDate(), earlyClose };
}

/** Finds the first session whose (close - margin) is after `from`. Searches up to 15 days ahead. */
export function nextSessionAfter(from: Date, marginMinutes = 0): SessionWindow | null {
  let day = DateTime.fromJSDate(from, { zone: NY_TZ }).startOf("day");
  for (let i = 0; i < 15; i++) {
    const s = sessionForDate(isoDate(day));
    if (s && s.close.getTime() - marginMinutes * 60_000 > from.getTime()) return s;
    day = day.plus({ days: 1 });
  }
  return null;
}

const minutes = (m: number) => m * 60_000;

/** The most recent regular session that has fully closed at or before `now`. */
export function previousSession(now: Date): SessionWindow | null {
  let day = DateTime.fromJSDate(now, { zone: NY_TZ }).startOf("day");
  for (let i = 0; i < 15; i++) {
    const s = sessionForDate(isoDate(day));
    if (s && s.close.getTime() <= now.getTime()) return s;
    day = day.minus({ days: 1 });
  }
  return null;
}

/**
 * While the market is closed, a due schedule's skip is reported onchain once per closed period (overnight, weekend,
 * holiday): only if nothing was reported since the most recent session close.
 */
export function shouldReportClosedSkip(lastSkipReportAtSec: number, now: Date): boolean {
  const prev = previousSession(now);
  if (!prev) return true;
  return lastSkipReportAtSec * 1000 < prev.close.getTime();
}

/**
 * Is the regular US equity session (NYSE, 09:30–16:00 America/New_York, Mon–Fri,
 * minus holidays, 13:00 close on early-close days) open for execution at `now`?
 * DST-safe: all wall-clock math happens in the IANA zone America/New_York.
 */
export function isUsMarketOpen(now: Date, opts: MarketOptions = {}): MarketStatus {
  const margin = opts.marginMinutes ?? 5;
  const ny = DateTime.fromJSDate(now, { zone: NY_TZ });

  if (!calendarCovers(ny)) {
    return {
      open: false,
      sessionOpen: false,
      reason: "outside-calendar",
      detail: `No NYSE holiday calendar loaded for ${ny.year}; executions are blocked.`,
      nextOpen: null,
      nextClose: null,
      session: null,
    };
  }

  const today = isoDate(ny);
  const session = sessionForDate(today);
  const t = now.getTime();

  const upcoming = (fromDate: Date) => {
    const s = nextSessionAfter(fromDate, margin);
    return s
      ? { nextOpen: new Date(s.open.getTime() + minutes(margin)), nextClose: new Date(s.close.getTime() - minutes(margin)), next: s }
      : { nextOpen: null, nextClose: null, next: null };
  };

  if (!session) {
    const u = upcoming(now);
    const holiday = NYSE_HOLIDAYS[today];
    return {
      open: false,
      sessionOpen: false,
      reason: holiday ? "holiday" : "weekend",
      detail: holiday ? `US market closed: ${holiday}.` : "US market closed for the weekend.",
      nextOpen: u.nextOpen,
      nextClose: u.nextClose,
      session: u.next,
    };
  }

  const open = session.open.getTime();
  const close = session.close.getTime();
  const execOpen = open + minutes(margin);
  const execClose = close - minutes(margin);

  if (t < open) {
    return {
      open: false,
      sessionOpen: false,
      reason: "pre-open",
      detail: "US market has not opened yet today.",
      nextOpen: new Date(execOpen),
      nextClose: new Date(execClose),
      session,
    };
  }
  if (t >= close) {
    const u = upcoming(new Date(close + 1));
    return {
      open: false,
      sessionOpen: false,
      reason: "after-close",
      detail: session.earlyClose ? "US market closed early today (13:00 ET)." : "US market closed for the day.",
      nextOpen: u.nextOpen,
      nextClose: u.nextClose,
      session: u.next,
    };
  }
  if (t < execOpen) {
    return {
      open: false,
      sessionOpen: true,
      reason: "opening-margin",
      detail: `Session just opened; waiting ${margin} min safety margin.`,
      nextOpen: new Date(execOpen),
      nextClose: new Date(execClose),
      session,
    };
  }
  if (t >= execClose) {
    const u = upcoming(new Date(close + 1));
    return {
      open: false,
      sessionOpen: true,
      reason: "closing-margin",
      detail: `Inside the last ${margin} min of the session; no new executions.`,
      nextOpen: u.nextOpen,
      nextClose: u.nextClose,
      session,
    };
  }
  return {
    open: true,
    sessionOpen: true,
    reason: "open",
    detail: session.earlyClose ? "US market open (early close 13:00 ET)." : "US market open.",
    nextOpen: new Date(execOpen),
    nextClose: new Date(execClose),
    session,
  };
}

/**
 * Execution windows (session +/- margin) for the next `days` New York calendar days,
 * as UTC-day offsets for the onchain session calendar. Closed days return opens=closes=0.
 */
export function onchainSessionWindows(from: Date, days: number, marginMinutes = 5) {
  const out: { utcDay: number; marketOpenSec: number; openSec: number; closeSec: number; date: string }[] = [];
  let day = DateTime.fromJSDate(from, { zone: NY_TZ }).startOf("day");
  for (let i = 0; i < days; i++) {
    const date = isoDate(day);
    if (!calendarCovers(day)) break;
    const s = sessionForDate(date);
    // The NY session 09:30–16:00 always lies inside a single UTC day (13:30–21:00 UTC in EDT, 14:30–21:00 in EST).
    const utcDay = Math.floor(day.set({ hour: 12 }).toMillis() / 86_400_000);
    if (s) {
      const dayStartUtc = utcDay * 86_400_000;
      out.push({
        utcDay,
        date,
        marketOpenSec: Math.round((s.open.getTime() - dayStartUtc) / 1000),
        openSec: Math.round((s.open.getTime() + minutes(marginMinutes) - dayStartUtc) / 1000),
        closeSec: Math.round((s.close.getTime() - minutes(marginMinutes) - dayStartUtc) / 1000),
      });
    } else {
      out.push({ utcDay, date, marketOpenSec: 0, openSec: 0, closeSec: 0 });
    }
    day = day.plus({ days: 1 });
  }
  return out;
}

/** Open time of the most recent regular session that has started at or before `now` (today's if open or closed today). */
export function mostRecentSessionOpen(now: Date): Date | null {
  let day = DateTime.fromJSDate(now, { zone: NY_TZ }).startOf("day");
  for (let i = 0; i < 15; i++) {
    const s = sessionForDate(isoDate(day));
    if (s && s.open.getTime() <= now.getTime()) return s.open;
    day = day.minus({ days: 1 });
  }
  return null;
}

export type ExecutionPhase = "closed" | "opening-margin" | "open" | "closing-margin";

export interface ExecutionWindow extends MarketStatus {
  phase: ExecutionPhase;
  marginMinutes: number;
  /** Regular session (real market hours) that is in progress, or the next one. */
  marketOpen: Date | null;
  marketClose: Date | null;
  /** Execution window inside that session (open + margin .. close - margin). */
  windowStart: Date | null;
  windowEnd: Date | null;
  /** Short status line, e.g. "Opens 09:30 ET · in 42m" or "US market open · closes in 3h 05m". */
  headline: string;
  /** Second line, e.g. "First execution window 09:35 ET". */
  subline: string;
}

const etTime = (d: Date) => DateTime.fromJSDate(d, { zone: NY_TZ }).toFormat("HH:mm");
const etDayTime = (d: Date, now: Date) => {
  const a = DateTime.fromJSDate(d, { zone: NY_TZ });
  const same = a.hasSame(DateTime.fromJSDate(now, { zone: NY_TZ }), "day");
  return same ? `${a.toFormat("HH:mm")} ET` : `${a.toFormat("ccc d LLL, HH:mm")} ET`;
};

/** Compact duration: "42m", "3h 05m", "2d 4h". */
export function formatIn(ms: number): string {
  const totalMin = Math.max(0, Math.ceil(ms / 60_000));
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m`;
}

/**
 * Single source of truth for "can we execute now, and when next?" Used by the header pill,
 * the preview's market check, the schedule screen, the schedules list and the keeper.
 */
export function getExecutionWindow(now: Date, marginMinutes = 5): ExecutionWindow {
  const st = isUsMarketOpen(now, { marginMinutes });
  const s = st.session;
  const marketOpen = s?.open ?? null;
  const marketClose = s?.close ?? null;
  const windowStart = s ? new Date(s.open.getTime() + minutes(marginMinutes)) : null;
  const windowEnd = s ? new Date(s.close.getTime() - minutes(marginMinutes)) : null;
  const t = now.getTime();
  let phase: ExecutionPhase = "closed";
  let headline: string;
  let subline: string;
  if (st.reason === "open") {
    phase = "open";
    headline = `US market open · closes in ${formatIn(marketClose!.getTime() - t)}`;
    subline = `Execution window until ${etTime(windowEnd!)} ET${s!.earlyClose ? " (early close 13:00 ET)" : ""}`;
  } else if (st.reason === "opening-margin") {
    phase = "opening-margin";
    headline = `Open · execution window starts in ${formatIn(windowStart!.getTime() - t)}`;
    subline = `First execution window ${etTime(windowStart!)} ET (${marginMinutes} min safety margin after the open)`;
  } else if (st.reason === "closing-margin") {
    phase = "closing-margin";
    // `st.session` already points at the current session here; the next window comes from nextOpen.
    headline = `Open · execution window closed (final ${marginMinutes} min)`;
    subline = st.nextOpen ? `Next execution window ${etDayTime(st.nextOpen, now)}` : st.detail;
  } else if (marketOpen && windowStart) {
    headline = `Opens ${etDayTime(marketOpen, now)} · in ${formatIn(marketOpen.getTime() - t)}`;
    subline = `First execution window ${etTime(windowStart)} ET`;
  } else {
    headline = "US market closed";
    subline = st.detail;
  }
  return { ...st, phase, marginMinutes, marketOpen, marketClose, windowStart, windowEnd, headline, subline };
}

/**
 * First instant >= max(dueAt, now) that is inside an execution window (holiday / early-close aware).
 * Null if no window is found in the loaded calendar.
 */
export function nextEligibleRun(dueAt: Date, now: Date, marginMinutes = 5): Date | null {
  const from = new Date(Math.max(dueAt.getTime(), now.getTime()));
  const st = isUsMarketOpen(from, { marginMinutes });
  return st.open ? from : st.nextOpen;
}

/**
 * Regular sessions to attest in MarketSessionGate for the next `days` New York calendar days:
 * holidays/weekends are omitted (no attestation = closed), early closes carry the 13:00 ET close.
 * `date` is the New York calendar date as YYYYMMDD; timestamps are unix seconds.
 */
export function gateSessionAttestations(from: Date, days: number) {
  const out: { date: number; openTs: number; closeTs: number }[] = [];
  let day = DateTime.fromJSDate(from, { zone: NY_TZ }).startOf("day");
  for (let i = 0; i < days; i++) {
    if (!calendarCovers(day)) break;
    const s = sessionForDate(isoDate(day));
    if (s) out.push({ date: Number(isoDate(day).replaceAll("-", "")), openTs: s.open.getTime() / 1000, closeTs: s.close.getTime() / 1000 });
    day = day.plus({ days: 1 });
  }
  return out;
}
