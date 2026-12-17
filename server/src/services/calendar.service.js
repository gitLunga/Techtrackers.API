/**
 * src/services/calendar.service.js
 * -----------------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 *   The SLA clock ran on wall-clock time. A ticket logged at 16:00 on Friday
 *   with a four-hour resolution target was "breached" by 20:00 that evening,
 *   and by Monday morning it had been escalated to level 3 and had sat in the
 *   overdue column all weekend — while the campus was shut and nobody could
 *   have touched it.
 *
 *   That is not a cosmetic reporting problem. It makes every figure the
 *   system produces wrong in the same direction:
 *
 *     - the breach count is inflated by every evening and weekend
 *     - technicians are escalated against for hours they were not at work
 *     - "percentage within SLA" cannot be quoted to anyone, because it
 *       measures the calendar rather than the service desk
 *
 *   For TUT, where the whole point is to report honestly on how support is
 *   performing, that makes the numbers worse than useless — they are
 *   confidently wrong.
 *
 * WHAT IT ACHIEVES
 *   Two pure functions that the SLA engine uses instead of subtracting and
 *   adding milliseconds:
 *
 *     elapsedWorkingMs(from, to)   how much WORKING time passed between two
 *                                  instants — evenings, weekends and public
 *                                  holidays excluded
 *     addWorkingMs(from, ms)       the instant that is `ms` of working time
 *                                  after `from`, skipping forward over any
 *                                  closed period
 *
 *   So "four working hours from Friday 16:00" is Monday 10:00, not Saturday
 *   20:00, and a ticket's remaining time stops counting down at close of
 *   business.
 *
 * CONFIGURATION, NOT CONVICTION
 *   Every value here is configurable, because none of it is mine to decide.
 *   TUT's hours, its working days and its holiday list belong to TUT. The
 *   defaults are ordinary South African office hours so the system is
 *   sensible out of the box, and `SLA_BUSINESS_HOURS=false` restores the old
 *   wall-clock behaviour exactly for anyone running a 24/7 desk.
 *
 * TIMEZONES ARE THE WHOLE DIFFICULTY
 *   "08:00" is meaningless without a zone, and a server set to UTC must still
 *   agree with a campus in SAST about when Tuesday starts. Everything stored
 *   and passed around stays a UTC instant; the zone is used only to work out
 *   which local day and local minute an instant falls on. That conversion is
 *   done with Intl.DateTimeFormat, which carries the IANA database, rather
 *   than with a hardcoded offset — South Africa has no DST today, but a fixed
 *   +02:00 would be a lie waiting to be told about any other zone.
 */
import env from '../config/env.js';
import logger from '../config/logger.js';


/* -------------------------------------------------------------- configuration */

/** "08:00" -> 480 (minutes past local midnight). */
function parseTimeOfDay(value, fallbackMinutes, label) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) {
    logger.warn(`${label} is not HH:MM ("${value}"); falling back to default`);
    return fallbackMinutes;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    logger.warn(`${label} is out of range ("${value}"); falling back to default`);
    return fallbackMinutes;
  }
  return hours * 60 + minutes;
}

/** "1,2,3,4,5" -> Set{1,2,3,4,5}, where 0 is Sunday (matching getUTCDay). */
function parseWorkingDays(value) {
  const days = String(value ?? '')
    .split(',')
    .map((d) => Number(d.trim()))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return new Set(days.length > 0 ? days : [1, 2, 3, 4, 5]);
}

/** "2027-01-01,2027-03-21" -> Set of YYYY-MM-DD strings. */
function parseHolidays(value) {
  return new Set(
    String(value ?? '')
      .split(',')
      .map((d) => d.trim())
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
  );
}

export const calendar = {
  enabled: env.SLA_BUSINESS_HOURS,
  timeZone: env.SLA_TIMEZONE,
  workingDays: parseWorkingDays(env.SLA_WORKING_DAYS),
  dayStartMinutes: parseTimeOfDay(env.SLA_DAY_START, 8 * 60, 'SLA_DAY_START'),
  dayEndMinutes: parseTimeOfDay(env.SLA_DAY_END, 16 * 60 + 30, 'SLA_DAY_END'),
  holidays: parseHolidays(env.SLA_HOLIDAYS),
};

if (calendar.enabled && calendar.dayEndMinutes <= calendar.dayStartMinutes) {
  // A zero- or negative-length working day would make every deadline
  // unreachable and every loop below run to its safety limit. Refuse at boot
  // rather than produce nonsense deadlines for months.
  throw new Error(
    `SLA_DAY_END (${env.SLA_DAY_END}) must be later than SLA_DAY_START (${env.SLA_DAY_START})`,
  );
}

/** Minutes of working time in one full working day. */
const workingDayMinutes = calendar.dayEndMinutes - calendar.dayStartMinutes;

/* ------------------------------------------------------------ zone arithmetic */

/**
 * Cached because this is called in a loop over days and constructing a
 * formatter is the expensive part — about 100x the cost of using one.
 */
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: calendar.timeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * An instant, expressed in the calendar's local timezone.
 * Returns { date: 'YYYY-MM-DD', minutes, weekday } where `minutes` is minutes
 * past local midnight and `weekday` is 0=Sunday.
 */
function localParts(instant) {
  const parts = {};
  for (const { type, value } of formatter.formatToParts(instant)) {
    if (type !== 'literal') parts[type] = value;
  }
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  // hour can come back as "24" at midnight in some engines' hourCycle.
  const hour = Number(parts.hour) % 24;
  const minutes = hour * 60 + Number(parts.minute);

  // Deriving the weekday from the local calendar date rather than from the
  // instant: on a date where the zone offset shifts, the two can differ.
  const [y, m, d] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();

  return { date, minutes, weekday, seconds: Number(parts.second) };
}

/** The UTC offset, in ms, that the calendar's zone had at this instant. */
function zoneOffsetMs(instant) {
  const { date, minutes, seconds } = localParts(instant);
  const [y, m, d] = date.split('-').map(Number);
  const asIfUtc = Date.UTC(y, m - 1, d, 0, minutes, seconds);
  // Rounded to the second: formatToParts gives no sub-second precision, and
  // without this the offset carries the instant's own milliseconds.
  return asIfUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant at `minutesPastMidnight` local time on local date `dateStr`. */
function instantAtLocalTime(dateStr, minutesPastMidnight) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const naive = Date.UTC(y, m - 1, d, 0, minutesPastMidnight);
  // First guess using the offset at the naive instant, then correct once:
  // on a DST boundary the offset at the guess can differ from the offset at
  // the answer. One correction is enough for every real zone.
  const firstGuess = new Date(naive - zoneOffsetMs(new Date(naive)));
  return new Date(naive - zoneOffsetMs(firstGuess));
}

/** The local date string `days` after `dateStr`. */
function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

/* --------------------------------------------------------------- the calendar */

/** Is this local date a day the service desk is open? */
export function isWorkingDate(dateStr, weekday) {
  if (calendar.holidays.has(dateStr)) return false;
  return calendar.workingDays.has(weekday);
}

/**
 * The working window on a local date, as instants, or null if closed.
 */
function windowFor(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (!isWorkingDate(dateStr, weekday)) return null;
  return {
    opens: instantAtLocalTime(dateStr, calendar.dayStartMinutes),
    closes: instantAtLocalTime(dateStr, calendar.dayEndMinutes),
  };
}

// A ticket should never need more than a few years of calendar walking. The
// cap turns a configuration mistake (every day a holiday, say) into a loud
// failure instead of a hung request.
const MAX_DAYS_SCANNED = 3650;

/**
 * Working milliseconds between two instants.
 *
 * Returns 0 when `to` is at or before `from`, so a clock can never run
 * backwards — which matters because `now` and a stored `createdAt` can be a
 * few milliseconds out of order across a clock adjustment.
 */
export function elapsedWorkingMs(from, to) {
  const start = from instanceof Date ? from : new Date(from);
  const end = to instanceof Date ? to : new Date(to);

  if (!calendar.enabled) return Math.max(0, end.getTime() - start.getTime());
  if (!(end > start)) return 0;

  let total = 0;
  let cursor = localParts(start).date;
  const lastDate = localParts(end).date;

  for (let scanned = 0; ; scanned += 1) {
    if (scanned > MAX_DAYS_SCANNED) {
      logger.error(
        `elapsedWorkingMs scanned ${MAX_DAYS_SCANNED} days without reaching the end instant — check SLA_WORKING_DAYS and SLA_HOLIDAYS`,
      );
      break;
    }

    const window = windowFor(cursor);
    if (window) {
      // Intersect [start, end] with this day's [opens, closes].
      const overlapStart = Math.max(start.getTime(), window.opens.getTime());
      const overlapEnd = Math.min(end.getTime(), window.closes.getTime());
      if (overlapEnd > overlapStart) total += overlapEnd - overlapStart;
    }

    if (cursor >= lastDate) break;
    cursor = addDays(cursor, 1);
  }

  return total;
}

/**
 * The instant `ms` of working time after `from`.
 *
 * Used to compute deadlines. "Four working hours from Friday 16:00" lands on
 * Monday morning, not Saturday evening.
 *
 * An instant outside working hours is first moved forward to the next
 * opening: a ticket logged at 22:00 starts its clock at 08:00 the next
 * working day, which is when anyone could first act on it.
 */
export function addWorkingMs(from, ms) {
  const start = from instanceof Date ? from : new Date(from);

  if (!calendar.enabled) return new Date(start.getTime() + ms);
  if (ms <= 0) return start;

  let remaining = ms;
  let cursor = localParts(start).date;
  let position = start.getTime();

  for (let scanned = 0; ; scanned += 1) {
    if (scanned > MAX_DAYS_SCANNED) {
      logger.error(
        `addWorkingMs scanned ${MAX_DAYS_SCANNED} days without consuming the duration — check SLA_WORKING_DAYS and SLA_HOLIDAYS`,
      );
      // Falling back to wall-clock is wrong, but a deadline that is wrong and
      // present beats a request that never returns.
      return new Date(position + remaining);
    }

    const window = windowFor(cursor);
    if (window) {
      // Never start counting before the day opens.
      const from_ = Math.max(position, window.opens.getTime());
      const available = window.closes.getTime() - from_;

      if (available > 0) {
        if (remaining <= available) return new Date(from_ + remaining);
        remaining -= available;
      }
    }

    cursor = addDays(cursor, 1);
    // Next day starts at its opening time, whatever the previous position was.
    const nextWindow = windowFor(cursor);
    position = nextWindow ? nextWindow.opens.getTime() : Date.parse(`${cursor}T00:00:00Z`);
  }
}

/** Minutes of working time in a standard working day — for reports. */
export const minutesPerWorkingDay = workingDayMinutes;

/** A one-line description, logged at boot so the active calendar is visible. */
export function describeCalendar() {
  if (!calendar.enabled) return 'disabled (SLA clock runs on wall-clock time, 24/7)';
  const days = [...calendar.workingDays].sort().join(',');
  return (
    `${env.SLA_DAY_START}-${env.SLA_DAY_END} ${calendar.timeZone}, ` +
    `days [${days}], ${calendar.holidays.size} holiday(s)`
  );
}

export default {
  calendar,
  elapsedWorkingMs,
  addWorkingMs,
  isWorkingDate,
  minutesPerWorkingDay,
  describeCalendar,
};
