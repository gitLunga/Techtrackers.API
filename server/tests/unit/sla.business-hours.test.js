/**
 * tests/unit/sla.business-hours.test.js
 * -----------------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 *   sla.evaluate.test.js covers the RULES — thresholds, breach flags,
 *   clamping — with the calendar switched off, because those rules are the
 *   same either way. This file covers what the calendar changes, which is the
 *   thing Phase 3 was for:
 *
 *     - a ticket logged on Friday afternoon must not burn its SLA over the
 *       weekend and arrive on Monday already escalated
 *     - a ticket ON_HOLD must not escalate while it waits on a part
 *     - coming off hold must move the deadline out, not forgive the time
 *       already used
 *
 *   Each of these was a real, wrong number before: every breach figure the
 *   system produced was inflated by every evening, weekend and hold.
 *
 * THE CALENDAR UNDER TEST
 *   The default: 08:00-16:30 Monday to Friday, Africa/Johannesburg (UTC+2,
 *   no DST). 2026-12-18 is a Friday, 2026-12-21 the following Monday.
 */
import { describe, it, expect } from 'vitest';

process.env.SLA_BUSINESS_HOURS = 'true';
process.env.SLA_TIMEZONE = 'Africa/Johannesburg';
process.env.SLA_DAY_START = '08:00';
process.env.SLA_DAY_END = '16:30';

const { evaluate, computeDeadlines } = await import('../../src/services/sla.service.js');
const { LOG_STATUS } = await import('../../src/constants/index.js');


/** 'YYYY-MM-DD HH:MM' in SAST -> Date. */
const sast = (s) => new Date(`${s.replace(' ', 'T')}:00+02:00`);
const inSast = (d) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
  }).format(d);

/** A ticket as the database holds it. */
function ticket({ createdAt, responseDueAt, resolutionDueAt, status = LOG_STATUS.IN_PROGRESS, ...rest }) {
  return { createdAt, responseDueAt, resolutionDueAt, status, escalationLevel: 0, pausedMs: 0, pausedAt: null, ...rest };
}

describe('deadlines land inside working hours', () => {
  it('pushes a Friday-afternoon resolution target to Monday', () => {
    // 4-hour target, logged at 16:00 on Friday. 30 minutes are left that day,
    // the remaining 3.5 hours run from Monday 08:00.
    const { resolutionDueAt } = computeDeadlines(
      { responseMinutes: 60, resolutionMinutes: 240 },
      sast('2026-12-18 16:00'),
    );
    expect(inSast(resolutionDueAt)).toBe(inSast(sast('2026-12-21 11:30')));
  });

  it('starts an overnight ticket at opening time, not at midnight', () => {
    const { responseDueAt } = computeDeadlines(
      { responseMinutes: 60, resolutionMinutes: 240 },
      sast('2026-12-17 23:30'),
    );
    expect(inSast(responseDueAt)).toBe(inSast(sast('2026-12-18 09:00')));
  });
});

describe('the weekend does not consume an SLA', () => {
  const log = ticket({
    createdAt: sast('2026-12-18 16:00'),
    responseDueAt: sast('2026-12-21 08:30'), // 1 working hour
    resolutionDueAt: sast('2026-12-21 11:30'), // 4 working hours
  });

  it('has consumed nothing by Saturday lunchtime', () => {
    // THE CASE THAT MOTIVATED PHASE 3. Under wall-clock this ticket was 20
    // hours into a 4-hour window by now: breached, escalated to level 3, and
    // sitting in the overdue column while the campus was shut.
    const result = evaluate(log, sast('2026-12-19 12:00'));

    // The 30 minutes of Friday only: 0.5 of 4 hours = 12.5%, rounded to 13.
    expect(result.percentConsumed).toBe(13);
    expect(result.dueEscalationLevel).toBe(0);
    expect(result.resolutionBreached).toBe(false);
  });

  it('has still consumed nothing by Sunday evening', () => {
    const result = evaluate(log, sast('2026-12-20 20:00'));
    expect(result.dueEscalationLevel).toBe(0);
    expect(result.resolutionBreached).toBe(false);
  });

  it('resumes consuming on Monday morning', () => {
    // 30 min Friday + 2 hours Monday = 2.5 of 4 hours = 62.5%, rounded to 63.
    const result = evaluate(log, sast('2026-12-21 10:00'));
    expect(result.percentConsumed).toBe(63);
    expect(result.dueEscalationLevel).toBe(1); // past half, not yet three quarters
  });

  it('breaches only once the working deadline really passes', () => {
    expect(evaluate(log, sast('2026-12-21 11:00')).resolutionBreached).toBe(false);
    expect(evaluate(log, sast('2026-12-21 12:00')).resolutionBreached).toBe(true);
  });

  it('reports working minutes remaining separately from wall-clock', () => {
    // Saturday noon. The deadline is still ~47 hours away by the clock, but
    // only 3.5 working hours of the budget are left. Both are true and the
    // UI needs the second to be honest.
    const result = evaluate(log, sast('2026-12-19 12:00'));
    expect(result.resolutionRemainingWorkingMinutes).toBe(210); // 3.5 hours
    expect(result.resolutionRemainingMinutes).toBeGreaterThan(2000); // wall-clock
  });
});

describe('a ticket ON HOLD stops the clock', () => {
  const base = {
    createdAt: sast('2026-12-17 09:00'),
    responseDueAt: sast('2026-12-17 10:00'),
    resolutionDueAt: sast('2026-12-17 13:00'), // 4 working hours
  };

  it('does not escalate while it waits', () => {
    // Put on hold at 10:00 with 3 of 4 hours still to run. Two days later it
    // must be exactly where it was left.
    const held = ticket({ ...base, status: LOG_STATUS.ON_HOLD, pausedAt: sast('2026-12-17 10:00') });

    const atHold = evaluate(held, sast('2026-12-17 10:00'));
    const muchLater = evaluate(held, sast('2026-12-21 15:00'));

    expect(muchLater.percentConsumed).toBe(atHold.percentConsumed);
    expect(muchLater.dueEscalationLevel).toBe(atHold.dueEscalationLevel);
    expect(muchLater.resolutionBreached).toBe(false);
    expect(muchLater.clockPaused).toBe(true);
  });

  it('would have breached and escalated without the hold', () => {
    // The control. Same ticket, same instant, simply not on hold — proving
    // the assertions above come from the pause and not from the calendar
    // happening to be closed.
    const running = ticket({ ...base, status: LOG_STATUS.IN_PROGRESS });
    const result = evaluate(running, sast('2026-12-21 15:00'));

    expect(result.resolutionBreached).toBe(true);
    expect(result.dueEscalationLevel).toBe(3);
    expect(result.clockPaused).toBe(false);
  });

  it('marks the clock as paused so the UI need not infer it', () => {
    const held = ticket({ ...base, status: LOG_STATUS.ON_HOLD, pausedAt: sast('2026-12-17 10:00') });
    expect(evaluate(held, sast('2026-12-18 09:00')).clockPaused).toBe(true);
  });

  it('does not pause a ticket that is ON_HOLD with no recorded start', () => {
    // Defensive: tickets that were already on hold before this feature
    // existed have no pausedAt. They must behave as they did rather than
    // freeze forever.
    const legacy = ticket({ ...base, status: LOG_STATUS.ON_HOLD, pausedAt: null });
    const result = evaluate(legacy, sast('2026-12-21 15:00'));
    expect(result.clockPaused).toBe(false);
    expect(result.resolutionBreached).toBe(true);
  });

  it('keeps counting the time used BEFORE the hold', () => {
    // A hold must not forgive time already spent, only stop new time
    // accruing. One hour of four was used before the hold: 25%.
    const held = ticket({ ...base, status: LOG_STATUS.ON_HOLD, pausedAt: sast('2026-12-17 10:00') });
    expect(evaluate(held, sast('2026-12-19 09:00')).percentConsumed).toBe(25);
  });
});
