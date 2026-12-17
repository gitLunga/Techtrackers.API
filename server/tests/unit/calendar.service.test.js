/**
 * tests/unit/calendar.service.test.js
 * -----------------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 *   This module decides when every SLA in the system is due. It is also date
 *   arithmetic across a timezone, which is the category of code that looks
 *   right, passes a casual check, and is quietly wrong at the edges — over a
 *   weekend, at a day boundary, on a holiday, at exactly closing time.
 *
 *   The expectations below were worked out by hand first and then checked
 *   against the implementation, not read off it. Several are written in both
 *   SAST and UTC so a reader can confirm them without doing the conversion.
 *
 * READING THE FIXTURES
 *   The calendar under test is the default: 08:00-16:30, Monday to Friday,
 *   Africa/Johannesburg, which is UTC+2 all year (South Africa has no DST).
 *   So a working day runs 06:00-14:30 UTC.
 *
 *     2026-12-17  Thursday
 *     2026-12-18  Friday
 *     2026-12-19  Saturday
 *     2026-12-20  Sunday
 *     2026-12-21  Monday
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  elapsedWorkingMs,
  addWorkingMs,
  isWorkingDate,
  minutesPerWorkingDay,
  calendar,
} from '../../src/services/calendar.service.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** SAST instant -> Date. 'YYYY-MM-DD HH:MM' in Africa/Johannesburg. */
const sast = (s) => new Date(`${s.replace(' ', 'T')}:00+02:00`);
/** Readable failure messages: an ISO string in SAST rather than UTC. */
const inSast = (d) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
  }).format(d);

// Tests that reconfigure the calendar must not leak into the ones that
// follow, so the environment is restored whatever happens.
afterEach(() => {
  delete process.env.SLA_HOLIDAYS;
  delete process.env.SLA_BUSINESS_HOURS;
  vi.resetModules();
});

describe('the default calendar', () => {
  it('is 08:00 to 16:30, Monday to Friday, in SAST', () => {
    expect(calendar.enabled).toBe(true);
    expect(calendar.timeZone).toBe('Africa/Johannesburg');
    expect([...calendar.workingDays].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(minutesPerWorkingDay).toBe(510); // 8.5 hours
  });

  it('treats weekends as closed', () => {
    expect(isWorkingDate('2026-12-18', 5)).toBe(true); // Friday
    expect(isWorkingDate('2026-12-19', 6)).toBe(false); // Saturday
    expect(isWorkingDate('2026-12-20', 0)).toBe(false); // Sunday
    expect(isWorkingDate('2026-12-21', 1)).toBe(true); // Monday
  });
});

describe('elapsedWorkingMs — time that actually counts against an SLA', () => {
  it('counts a plain stretch inside one working day', () => {
    expect(elapsedWorkingMs(sast('2026-12-17 09:00'), sast('2026-12-17 12:00'))).toBe(3 * HOUR);
  });

  it('counts nothing across a weekend', () => {
    // THE HEADLINE CASE. Under the old wall-clock arithmetic this was 32
    // hours, which is how a Friday-afternoon ticket arrived on Monday already
    // escalated to level 3 for time nobody could have worked.
    expect(elapsedWorkingMs(sast('2026-12-19 10:00'), sast('2026-12-20 18:00'))).toBe(0);
  });

  it('counts only the open part of a Friday evening into Monday morning', () => {
    // 16:00-16:30 Friday = 30 min, then 08:00-09:00 Monday = 60 min.
    const elapsed = elapsedWorkingMs(sast('2026-12-18 16:00'), sast('2026-12-21 09:00'));
    expect(elapsed).toBe(90 * MINUTE);
  });

  it('ignores time before opening and after closing', () => {
    // 06:00 to 22:00 on one working day is still only the 8.5 hours open.
    expect(elapsedWorkingMs(sast('2026-12-17 06:00'), sast('2026-12-17 22:00'))).toBe(
      510 * MINUTE,
    );
  });

  it('counts a full working day as 8.5 hours, not 24', () => {
    expect(elapsedWorkingMs(sast('2026-12-17 00:00'), sast('2026-12-18 00:00'))).toBe(
      510 * MINUTE,
    );
  });

  it('counts a working week as five days, not seven', () => {
    // Monday 00:00 to the next Monday 00:00.
    expect(elapsedWorkingMs(sast('2026-12-14 00:00'), sast('2026-12-21 00:00'))).toBe(
      5 * 510 * MINUTE,
    );
  });

  it('returns 0 when the end is before the start', () => {
    // Guards against a clock adjustment making `now` earlier than createdAt
    // and a countdown running backwards.
    expect(elapsedWorkingMs(sast('2026-12-17 12:00'), sast('2026-12-17 09:00'))).toBe(0);
  });

  it('returns 0 for a zero-length interval', () => {
    expect(elapsedWorkingMs(sast('2026-12-17 09:00'), sast('2026-12-17 09:00'))).toBe(0);
  });

  it('accepts ISO strings as well as Dates', () => {
    const a = elapsedWorkingMs('2026-12-17T07:00:00Z', '2026-12-17T10:00:00Z');
    const b = elapsedWorkingMs(sast('2026-12-17 09:00'), sast('2026-12-17 12:00'));
    expect(a).toBe(b);
  });
});

describe('addWorkingMs — where a deadline actually lands', () => {
  it('stays inside the day when there is room', () => {
    const due = addWorkingMs(sast('2026-12-17 09:00'), 2 * HOUR);
    expect(inSast(due)).toBe(inSast(sast('2026-12-17 11:00')));
  });

  it('carries a Friday afternoon over the weekend to Monday', () => {
    // THE CASE THAT MOTIVATED ALL OF THIS. Friday 16:00 + 4 working hours:
    // 30 minutes left on Friday, the remaining 3.5 hours from Monday 08:00.
    const due = addWorkingMs(sast('2026-12-18 16:00'), 4 * HOUR);
    expect(inSast(due)).toBe(inSast(sast('2026-12-21 11:30')));
    // Under wall-clock this was Saturday 20:00 — a deadline on a closed campus.
    expect(due.getTime()).toBeGreaterThan(sast('2026-12-20 23:59').getTime());
  });

  it('starts the clock at opening for a ticket logged overnight', () => {
    // Logged at 22:00, nobody can act until 08:00, so the hour runs 08:00-09:00.
    const due = addWorkingMs(sast('2026-12-17 22:00'), 1 * HOUR);
    expect(inSast(due)).toBe(inSast(sast('2026-12-18 09:00')));
  });

  it('starts the clock at opening for a ticket logged at the weekend', () => {
    const due = addWorkingMs(sast('2026-12-19 11:00'), 1 * HOUR);
    expect(inSast(due)).toBe(inSast(sast('2026-12-21 09:00')));
  });

  it('spans several days for a long target', () => {
    // 3 working days from Thursday 09:00 = Thursday, Friday, Monday -> Tuesday 09:00.
    const due = addWorkingMs(sast('2026-12-17 09:00'), 3 * 510 * MINUTE);
    expect(inSast(due)).toBe(inSast(sast('2026-12-22 09:00')));
  });

  it('lands exactly at closing time without rolling to the next day', () => {
    // An off-by-one here would push every end-of-day deadline into tomorrow.
    const due = addWorkingMs(sast('2026-12-17 16:00'), 30 * MINUTE);
    expect(inSast(due)).toBe(inSast(sast('2026-12-17 16:30')));
  });

  it('is the inverse of elapsedWorkingMs', () => {
    // The two functions must agree, or a deadline and the countdown towards
    // it disagree with each other.
    for (const minutes of [15, 60, 240, 510, 1200, 3000]) {
      const from = sast('2026-12-17 09:17');
      const due = addWorkingMs(from, minutes * MINUTE);
      expect(elapsedWorkingMs(from, due), `${minutes} minutes`).toBe(minutes * MINUTE);
    }
  });

  it('returns the start instant unchanged for a zero or negative duration', () => {
    const from = sast('2026-12-17 09:00');
    expect(addWorkingMs(from, 0).getTime()).toBe(from.getTime());
    expect(addWorkingMs(from, -5000).getTime()).toBe(from.getTime());
  });
});

describe('public holidays', () => {
  it('skips a configured holiday', async () => {
    // Loaded in isolation with its own configuration, because the calendar is
    // read from env once at import.
    process.env.SLA_HOLIDAYS = '2026-12-18';
    process.env.SLA_TIMEZONE = 'Africa/Johannesburg';
    // resetModules clears the module cache so env.js re-reads process.env and
    // the calendar is rebuilt. A query-string cache-buster does not work:
    // Vite cannot resolve a dynamic import built from a template literal.
    vi.resetModules();
    const mod = await import('../../src/services/calendar.service.js');

    // Thursday 16:00 + 1 working hour. Friday is a holiday, so it lands on
    // Monday: 30 min Thursday, 30 min from Monday 08:00.
    const due = mod.addWorkingMs(sast('2026-12-17 16:00'), 1 * HOUR);
    expect(inSast(due)).toBe(inSast(sast('2026-12-21 08:30')));

    // And no working time is counted on the holiday itself.
    expect(mod.elapsedWorkingMs(sast('2026-12-18 08:00'), sast('2026-12-18 16:00'))).toBe(0);

  });
});

describe('with business hours switched off', () => {
  it('behaves exactly as wall-clock time did', async () => {
    // The escape hatch for a 24/7 desk. It must be a true no-op, or turning
    // the feature off becomes its own source of wrong numbers.
    process.env.SLA_BUSINESS_HOURS = 'false';
    vi.resetModules();
    const mod = await import('../../src/services/calendar.service.js');

    const from = sast('2026-12-18 16:00');
    const to = sast('2026-12-21 09:00');
    expect(mod.elapsedWorkingMs(from, to)).toBe(to.getTime() - from.getTime());
    expect(mod.addWorkingMs(from, 4 * HOUR).getTime()).toBe(from.getTime() + 4 * HOUR);
  });
});
