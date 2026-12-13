import { describe, expect, it } from 'vitest';
import { formatClock, formatDate, formatDateTime, formatDayHeading, formatDayMonth, formatFullDateTime, formatFullDay, formatTime, relativeDay, relativeTime, whenWords } from './dates.ts';

const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

describe('dates', () => {
  it('uses en-GB whatever the browser says', () => {
    const d = local(2026, 10, 12, 14, 5);
    expect(formatTime(d)).toBe('14:05');
    expect(formatDayMonth(d)).toBe('12 Oct');
    expect(formatDate(d)).toBe('12 Oct 2026');
    expect(formatDate(d, true)).toBe('12 October 2026');
    expect(formatDateTime(d)).toBe('12 Oct 2026, 14:05');
  });

  it('names nearby days', () => {
    const now = local(2026, 10, 18);
    expect(formatDayHeading(local(2026, 10, 18, 8), now)).toBe('Today');
    expect(formatDayHeading(local(2026, 10, 17, 23), now)).toBe('Yesterday');
    expect(formatDayHeading(local(2026, 10, 12), now)).toBe('Mon 12 Oct');
    expect(formatDayHeading(local(2025, 10, 12), now)).toBe('Sun, 12 Oct 2025');
  });

  it('gives relative times, then dates', () => {
    const now = local(2026, 10, 18).getTime();
    expect(relativeTime(new Date(now - 20_000), now)).toBe('just now');
    expect(relativeTime(new Date(now - 3 * 3_600_000), now)).toBe('3 hours ago');
    expect(relativeTime(new Date(now - 86_400_000), now)).toBe('yesterday');
    expect(relativeTime(local(2026, 9, 2), now)).toBe('2 Sept');
    expect(relativeTime(local(2025, 9, 2), now)).toBe('2 Sept 2025');
  });

  it('shows the time today and the day before', () => {
    expect(formatClock(new Date())).toMatch(/^\d\d:\d\d$/);
    expect(formatClock(local(2020, 1, 5))).toBe('5 Jan');
  });

  it('spells a moment and a calendar day out in full, for detail popovers', () => {
    expect(formatFullDateTime(local(2026, 11, 30, 14, 5))).toBe('Monday, 30 November 2026, 14:05');
    expect(formatFullDay('2026-12-04')).toBe('Friday, 4 December 2026');
  });

  it('counts calendar days to or from a due date', () => {
    const now = local(2026, 11, 30, 23, 50);
    expect(relativeDay('2026-11-30', now)).toBe('today');
    expect(relativeDay('2026-12-01', now)).toBe('tomorrow');
    expect(relativeDay('2026-11-29', now)).toBe('yesterday');
    expect(relativeDay('2026-12-04', now)).toBe('in 4 days');
    expect(relativeDay('2026-11-20', now)).toBe('10 days ago');
    expect(relativeDay('2027-01-30', now)).toBe('in 2 months');
  });

  it('gives a moment in full with how long ago', () => {
    const now = local(2026, 11, 30, 15, 5).getTime();
    expect(whenWords(local(2026, 11, 30, 12, 5), now)).toEqual({ full: 'Monday, 30 November 2026, 12:05', relative: '3 hours ago' });
    expect(whenWords(local(2026, 10, 30, 12, 5), now).relative).toBe('4 weeks ago');
  });
});
