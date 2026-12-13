// Dates and times in one locale, whatever the browser's language: en-GB (24-hour, day before month).

export const LOCALE = 'en-GB';

type When = string | number | Date;
const at = (w: When) => (w instanceof Date ? w : new Date(w));
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE, o);

const TIME = fmt({ hour: '2-digit', minute: '2-digit' });
const DAY_MONTH = fmt({ day: 'numeric', month: 'short' });
const DATE = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const LONG_DATE = fmt({ day: 'numeric', month: 'long', year: 'numeric' });
const DATE_TIME = fmt({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const SHORT_DATE_TIME = fmt({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const WEEKDAY = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const WEEKDAY_YEAR = fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

export const sameDay = (a: When, b: When) => at(a).toDateString() === at(b).toDateString();
export const isToday = (w: When) => sameDay(w, Date.now());

/** 14:05 */
export const formatTime = (w: When) => TIME.format(at(w));
/** 12 Oct */
export const formatDayMonth = (w: When) => DAY_MONTH.format(at(w));
/** 12 Oct 2026, or 12 October 2026 with `long` */
export const formatDate = (w: When, long = false) => (long ? LONG_DATE : DATE).format(at(w));
/** A due date (`YYYY-MM-DD`, a calendar day): 20 Nov this year, else 20 Nov 2027. */
export function formatDue(iso: string, now = new Date()): string {
  const [y, m, d] = iso.split('-').map(Number);
  const day = new Date(y!, (m ?? 1) - 1, d ?? 1);
  return day.getFullYear() === now.getFullYear() ? DAY_MONTH.format(day) : DATE.format(day);
}

/** 12 Oct 2026, 14:05 (titles and tooltips) */
export const formatDateTime = (w: When) => DATE_TIME.format(at(w));
/** 12 Oct, 14:05 */
export const formatShortDateTime = (w: When) => SHORT_DATE_TIME.format(at(w));
/** The time today, else the day: 14:05 or 12 Oct */
export const formatClock = (w: When) => (isToday(w) ? formatTime(w) : formatDayMonth(w));

/** Today, Yesterday, or Mon 12 Oct (with the year when it isn't this one). */
export function formatDayHeading(w: When, now: When = Date.now()): string {
  const d = at(w);
  const today = at(now);
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return 'Yesterday';
  return (d.getFullYear() === today.getFullYear() ? WEEKDAY : WEEKDAY_YEAR).format(d);
}

/** "3 hours ago", "yesterday", or a date for older ones. */
export function relativeTime(iso: When, now = Date.now()): string {
  const diff = (at(iso).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return abs > 86400 * 300 ? formatDate(iso) : formatDayMonth(iso);
}

// --- In full, for detail popovers ---

const FULL_DAY = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const DAY_MS = 86_400_000;
const calendarDay = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
};
const midnight = (w: When) => {
  const d = at(w);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

/** Monday, 30 November 2026, 14:05 */
export const formatFullDateTime = (w: When) => `${FULL_DAY.format(at(w))}, ${formatTime(w)}`;
/** A calendar day (`YYYY-MM-DD`): Friday, 4 December 2026 */
export const formatFullDay = (iso: string) => FULL_DAY.format(calendarDay(iso));

/** Some days, weeks, months or years from now, signed: "in 4 days", "last month". */
function relativeSpan(days: number): string {
  const abs = Math.abs(days);
  if (abs < 14) return rtf.format(days, 'day');
  if (abs < 60) return rtf.format(Math.round(days / 7), 'week');
  if (abs < 365) return rtf.format(Math.round(days / 30), 'month');
  return rtf.format(Math.round(days / 365), 'year');
}

/** A calendar day from today: today, tomorrow, in 4 days, 10 days ago, in 2 months. */
export const relativeDay = (iso: string, now: When = Date.now()) => relativeSpan(Math.round((calendarDay(iso).getTime() - midnight(now).getTime()) / DAY_MS));

/** A moment in full and how long ago or ahead, without ever falling back to a date. */
export function whenWords(w: When, now = Date.now()): { full: string; relative: string } {
  const abs = Math.abs(at(w).getTime() - now);
  return { full: formatFullDateTime(w), relative: abs < DAY_MS * 7 ? relativeTime(w, now) : relativeSpan(Math.round((at(w).getTime() - now) / DAY_MS)) };
}
