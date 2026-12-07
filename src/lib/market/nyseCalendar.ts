/**
 * NYSE holiday and early-close calendar, 2026–2027.
 *
 * Source: NYSE "Holidays & Trading Hours"
 *   https://www.nyse.com/trade/hours-calendars  (retrieved 2026-12-07)
 *
 * Dates are calendar dates in America/New_York (ISO yyyy-mm-dd).
 * Early closes end the regular session at 13:00 ET.
 * Extend this file (and its tests) before 2028.
 */
export const NYSE_CALENDAR_SOURCE = "https://www.nyse.com/trade/hours-calendars";

export const NYSE_CALENDAR_YEARS = [2026, 2027] as const;

export const NYSE_HOLIDAYS: Record<string, string> = {
  // 2026
  "2026-01-01": "New Year's Day",
  "2026-01-19": "Martin Luther King, Jr. Day",
  "2026-02-16": "Washington's Birthday",
  "2026-04-03": "Good Friday",
  "2026-05-25": "Memorial Day",
  "2026-06-19": "Juneteenth National Independence Day",
  "2026-07-03": "Independence Day (observed)",
  "2026-09-07": "Labor Day",
  "2026-11-26": "Thanksgiving Day",
  "2026-12-25": "Christmas Day",
  // 2027
  "2027-01-01": "New Year's Day",
  "2027-01-18": "Martin Luther King, Jr. Day",
  "2027-02-15": "Washington's Birthday",
  "2027-03-26": "Good Friday",
  "2027-05-31": "Memorial Day",
  "2027-06-18": "Juneteenth National Independence Day (observed)",
  "2027-07-05": "Independence Day (observed)",
  "2027-09-06": "Labor Day",
  "2027-11-25": "Thanksgiving Day",
  "2027-12-24": "Christmas Day (observed)",
};

/** Regular session closes at 13:00 ET on these dates. */
export const NYSE_EARLY_CLOSES: Record<string, string> = {
  "2026-11-27": "Day after Thanksgiving",
  "2026-12-24": "Christmas Eve",
  "2027-11-26": "Day after Thanksgiving",
};
