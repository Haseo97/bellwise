/**
 * Human-readable label for MarketSessionGate.isSessionLive() reasons on /gate.
 * The contract enum stays as deployed; this maps it in the frontend using the attested session times, so
 * "NoSession" before today's open reads "Session not started" instead of "No attested session now".
 */
import { DateTime } from "luxon";
import { NY_TZ, nextSessionAfter, sessionForDate } from "./session";

export interface AttestedSession {
  /** Unix ms. */
  openTs: number;
  closeTs: number;
}

export interface GateLabelInput {
  reason: string;
  /** Chain time the reason was read at, unix ms. */
  now: number;
  /** Session attested for the current UTC day (as returned by sessionAt), or null. */
  session: AttestedSession | null;
  openMarginSec: number;
  closeMarginSec: number;
}

const et = (ms: number) => DateTime.fromMillis(ms, { zone: NY_TZ }).toFormat("HH:mm");
const etDay = (ms: number) => DateTime.fromMillis(ms, { zone: NY_TZ }).toFormat("ccc d LLL");

function nextSessionLabel(now: number): string {
  const next = nextSessionAfter(new Date(now));
  return next ? `next session ${etDay(next.open.getTime())} ${et(next.open.getTime())} ET` : "next session not in the calendar";
}

/** True if the NYSE calendar has a regular session on `now`'s New York date. */
function sessionToday(now: number): AttestedSession | null {
  const s = sessionForDate(DateTime.fromMillis(now, { zone: NY_TZ }).toISODate()!);
  return s ? { openTs: s.open.getTime(), closeTs: s.close.getTime() } : null;
}

export function gateReasonLabel(i: GateLabelInput): string {
  const { reason, now, session } = i;
  switch (reason) {
    case "Live":
      return "Live";
    case "NoSession": {
      // The gate keys sessions by UTC day; resolve "today" on the New York date for the label.
      const s = session && now < session.closeTs ? session : sessionToday(now) ?? session;
      if (s && now < s.openTs) return `Session not started · opens ${et(s.openTs)} ET`;
      if (s && now >= s.closeTs) return `Session ended · ${nextSessionLabel(now)}`;
      return "No session today (market holiday/weekend)";
    }
    case "BeforeOpenMargin":
      return session ? `Opening margin · live from ${et(session.openTs + i.openMarginSec * 1000)} ET` : "Opening margin";
    case "AfterCloseMargin":
      return session ? `Closing margin · window closed at ${et(session.closeTs - i.closeMarginSec * 1000)} ET` : "Closing margin";
    case "FeedStale":
      return "Feed older than heartbeat + grace";
    case "FeedNotThisSession":
      return "No feed update since the open";
    case "Paused":
      return "Feed paused";
    case "CorporateActionPending":
      return "Corporate action pending";
    case "FeedNotRegistered":
      return "Not registered";
    default:
      return reason;
  }
}
