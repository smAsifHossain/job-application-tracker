import { describe, expect, it } from 'vitest';
import type { Job } from './types';
import {
  activeYears,
  addDays,
  appliedStatusCounts,
  headline,
  level,
  monthGrid,
  perDay,
  perMonth,
  pipeline,
  streaks,
  weekGrid,
  yearRange,
} from './stats';

let n = 0;
const job = (status: string, appliedOn = '', extra: Partial<Job> = {}): Job => ({
  key: `applied:${++n}`,
  list: 'applied',
  id: String(n),
  employer: `E${n % 3}`,
  role: 'R',
  favourite: false,
  followUpManual: false,
  nextActionManual: false,
  status,
  appliedOn,
  followUpDue: '',
  nextAction: '',
  link: '',
  contact: '',
  emailUsed: '',
  duties: '',
  notes: '',
  driveLink: '',
  row: n,
  ...extra,
});

describe('status counts', () => {
  it('lists every known status, then unknown ones', () => {
    const c = appliedStatusCounts([job('Applied'), job('Applied'), job('Ghosted')]);
    expect(c[0]).toEqual({ status: 'Applied', count: 2 });
    expect(c.find((x) => x.status === 'Offer')?.count).toBe(0);
    expect(c.at(-1)).toEqual({ status: 'Ghosted', count: 1 });
  });
});

describe('pipeline', () => {
  it('counts the furthest step reached', () => {
    const p = pipeline([
      job('Applied'),
      job('Follow-up sent'),
      job('Rejected'),
      job('Interviewing'),
      job('Offer'),
      job('Withdrawn'),
    ]);
    expect(p.map((s) => s.count)).toEqual([6, 4, 3, 2, 1]);
  });
});

describe('headline', () => {
  it('adds up the main numbers', () => {
    const applied = [
      job('Applied', '2026-12-03', { nextAction: 'Follow up now' }),
      job('Follow-up sent', '2026-12-01', { nextAction: 'Await response' }),
      job('Rejected', '2026-11-20'),
      job('Interviewing', '2026-11-02'),
      job('Applied', ''),
    ];
    const todo = [job('To apply', '', { list: 'industry' }), job('Skip', '', { list: 'academia' })];
    const h = headline(applied, todo, '2026-12-25');
    expect(h).toMatchObject({
      total: 5,
      thisMonth: 2,
      lastMonth: 2,
      followedUp: 1,
      followUpsDue: 1,
      awaitingReply: 1,
      heardBack: 2,
      interviewing: 1,
      rejected: 1,
      noDate: 1,
      toApply: 1,
    });
    expect(h.responseRate).toBeCloseTo(0.4);
  });
  it('handles January (last month is December of the year before)', () => {
    expect(headline([job('Applied', '2025-12-31')], [], '2026-01-05').lastMonth).toBe(1);
  });
});

describe('over time', () => {
  const days = perDay([
    job('Applied', '2026-12-24'),
    job('Applied', '2026-12-24'),
    job('Applied', '2026-12-23'),
    job('Applied', '2026-12-20'),
    job('Applied', 'bad'),
  ]);

  it('counts per day and skips bad dates', () => {
    expect(days.get('2026-12-24')).toBe(2);
    expect(days.size).toBe(3);
  });

  it('counts the last 12 months, oldest first', () => {
    const m = perMonth(days, '2026-12-25');
    expect(m).toHaveLength(12);
    expect(m[0].month).toBe('2026-01');
    expect(m[11]).toEqual({ month: '2026-12', count: 4 });
    expect(perMonth(days, '2027-02-01', 3).map((x) => x.month)).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('finds streaks', () => {
    expect(streaks(days, '2026-12-25')).toEqual({
      activeDays: 3,
      current: 2,
      longest: 2,
      busiest: { day: '2026-12-24', count: 2 },
    });
    expect(streaks(days, '2026-12-24').current).toBe(2);
    expect(streaks(days, '2026-12-27').current).toBe(0);
    expect(streaks(new Map(), '2026-12-27')).toEqual({ activeDays: 0, current: 0, longest: 0, busiest: null });
  });

  it('lists active years, newest first', () => {
    expect(activeYears(new Map([['2024-05-01', 1]]), '2026-12-25')).toEqual([2026, 2024]);
  });
});

describe('grids', () => {
  it('builds Sunday-first week columns covering a range', () => {
    const w = weekGrid('2026-01-01', '2026-12-31'); // Jan 1, 2026 is a Thursday
    expect(w[0]).toEqual([null, null, null, null, '2026-01-01', '2026-01-02', '2026-01-03']);
    expect(w.flat().filter(Boolean)).toHaveLength(365);
    expect(w.every((week) => week.length === 7)).toBe(true);
  });

  it('covers the last 12 months ending today', () => {
    const [from, to] = yearRange('last', '2026-12-25');
    expect(to).toBe('2026-12-25');
    expect(addDays(from, 364)).toBe(to);
  });

  it('builds a month calendar', () => {
    const m = monthGrid('2026-02'); // Feb 2026 starts on a Sunday, 28 days
    expect(m).toHaveLength(4);
    expect(m[0][0]).toBe('2026-02-01');
    expect(monthGrid('2026-12').flat().filter(Boolean)).toHaveLength(31);
  });

  it('maps counts to 5 shades', () => {
    expect([0, 1, 2, 3].map((c) => level(c, 3))).toEqual([0, 2, 3, 4]);
    expect(level(1, 1)).toBe(4);
    expect([0, 1, 5, 10, 20].map((c) => level(c, 20))).toEqual([0, 1, 1, 2, 4]);
  });
});
