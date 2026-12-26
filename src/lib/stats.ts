/**
 * Numbers for the dashboard. Pure functions of the loaded jobs, so they are easy to test.
 * "Applications" means rows on the Applications tab; "To apply" rows are counted separately.
 */
import { APPLIED_STATUSES, TODO_STATUSES } from './schema';
import type { Job } from './types';

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const iso = (t: number) => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
export const addDays = (day: string, n: number) => iso(utc(day) + n * DAY);
/** 0 = Sunday … 6 = Saturday */
export const weekday = (day: string) => new Date(utc(day)).getUTCDay();
const VALID = /^\d{4}-\d{2}-\d{2}$/;

// ---------- statuses ----------

export interface StatusCount {
  status: string;
  count: number;
}

/** Every known status in its usual order (zeros included), then any others the sheet uses. */
export function statusCounts(jobs: Job[], known: string[]): StatusCount[] {
  const m = new Map<string, number>();
  for (const j of jobs) {
    const s = j.status.trim() || 'No status';
    m.set(s, (m.get(s) ?? 0) + 1);
  }
  const out = known.map((s) => ({ status: s, count: m.get(s) ?? 0 }));
  for (const [s, count] of m) if (!known.includes(s)) out.push({ status: s, count });
  return out;
}

export const appliedStatusCounts = (applied: Job[]) => statusCounts(applied, APPLIED_STATUSES);
export const todoStatusCounts = (todo: Job[]) => statusCounts(todo, TODO_STATUSES);

// ---------- how far applications got ----------

/**
 * The furthest step each application has reached, judged from its current status.
 * A rejection still counts as hearing back; a withdrawn or closed one counts as applied only.
 */
const STAGE: Record<string, number> = {
  'Follow-up sent': 1,
  'Follow-up email not found': 1,
  'Follow-up reply received': 2,
  Rejected: 2,
  Interviewing: 3,
  Offer: 4,
  Accepted: 4,
  Declined: 4,
};

export interface Stage {
  label: string;
  count: number;
}

export function pipeline(applied: Job[]): Stage[] {
  const reached = [0, 0, 0, 0, 0];
  for (const j of applied) {
    const s = STAGE[j.status] ?? 0;
    for (let i = 0; i <= s; i++) reached[i]++;
  }
  return [
    { label: 'Applied', count: reached[0] },
    { label: 'Followed up or heard back', count: reached[1] },
    { label: 'Heard back', count: reached[2] },
    { label: 'Interviewed', count: reached[3] },
    { label: 'Got an offer', count: reached[4] },
  ];
}

// ---------- headline numbers ----------

export interface Headline {
  total: number;
  employers: number;
  thisMonth: number;
  lastMonth: number;
  followedUp: number;
  followUpsDue: number;
  awaitingReply: number;
  repliesToAnswer: number;
  heardBack: number;
  /** Share of applications that heard back (reply, rejection, interview or offer), 0–1. */
  responseRate: number;
  interviewing: number;
  offers: number;
  rejected: number;
  noDate: number;
  toApply: number;
}

export function headline(applied: Job[], todo: Job[], today: string): Headline {
  const month = today.slice(0, 7);
  const prev = addDays(`${month}-01`, -1).slice(0, 7);
  const count = (f: (j: Job) => boolean) => applied.filter(f).length;
  const stage = (j: Job) => STAGE[j.status] ?? 0;
  const heardBack = count((j) => stage(j) >= 2);
  return {
    total: applied.length,
    employers: new Set(applied.map((j) => j.employer.trim().toLowerCase()).filter(Boolean)).size,
    thisMonth: count((j) => j.appliedOn.startsWith(month)),
    lastMonth: count((j) => j.appliedOn.startsWith(prev)),
    followedUp: count((j) => /^Follow-up (sent|reply received|email not found)$/.test(j.status)),
    followUpsDue: count((j) => j.nextAction === 'Follow up now'),
    awaitingReply: count((j) => j.nextAction === 'Await response'),
    repliesToAnswer: count((j) => j.nextAction === 'Reply to follow-up'),
    heardBack,
    responseRate: applied.length ? heardBack / applied.length : 0,
    interviewing: count((j) => j.status === 'Interviewing'),
    offers: count((j) => stage(j) >= 4),
    rejected: count((j) => j.status === 'Rejected'),
    noDate: count((j) => !VALID.test(j.appliedOn)),
    toApply: todo.filter((j) => j.status === 'To apply' || j.status === 'In progress').length,
  };
}

// ---------- over time ----------

/** Applications per day, keyed by ISO date. Rows without a valid date are left out. */
export function perDay(applied: Pick<Job, 'appliedOn'>[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const j of applied) if (VALID.test(j.appliedOn)) m.set(j.appliedOn, (m.get(j.appliedOn) ?? 0) + 1);
  return m;
}

export interface MonthCount {
  /** yyyy-mm */
  month: string;
  count: number;
}

/** The last `n` months up to and including today's, oldest first. */
export function perMonth(days: Map<string, number>, today: string, n = 12): MonthCount[] {
  const out: MonthCount[] = [];
  let y = +today.slice(0, 4);
  let m = +today.slice(5, 7);
  for (let i = 0; i < n; i++) {
    out.unshift({ month: `${y}-${pad(m)}`, count: 0 });
    if (--m === 0) {
      m = 12;
      y--;
    }
  }
  const index = new Map(out.map((o, i) => [o.month, i]));
  for (const [day, c] of days) {
    const i = index.get(day.slice(0, 7));
    if (i !== undefined) out[i].count += c;
  }
  return out;
}

export interface Streaks {
  activeDays: number;
  /** Days in a row with at least one application, ending today (or yesterday, if today has none yet). */
  current: number;
  longest: number;
  busiest: { day: string; count: number } | null;
}

export function streaks(days: Map<string, number>, today: string): Streaks {
  const sorted = [...days.keys()].filter((d) => (days.get(d) ?? 0) > 0).sort();
  let longest = 0;
  let run = 0;
  let prev = '';
  for (const d of sorted) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  let current = 0;
  let d = days.get(today) ? today : addDays(today, -1);
  while (days.get(d)) {
    current++;
    d = addDays(d, -1);
  }
  let busiest: Streaks['busiest'] = null;
  for (const day of sorted) {
    const c = days.get(day)!;
    if (!busiest || c > busiest.count) busiest = { day, count: c };
  }
  return { activeDays: sorted.length, current, longest, busiest };
}

// ---------- calendar grids ----------

/** A cell is a date, or null where the grid pads past its range. */
export type Week = (string | null)[];

/**
 * Columns of weeks (Sunday first) covering `from`…`to`, like GitHub's contribution graph.
 * Days outside the range are null.
 */
export function weekGrid(from: string, to: string): Week[] {
  const weeks: Week[] = [];
  let day = addDays(from, -weekday(from));
  while (day <= to) {
    const week: Week = [];
    for (let i = 0; i < 7; i++) {
      week.push(day >= from && day <= to ? day : null);
      day = addDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** The year grid's range: a calendar year, or the 12 months ending today. */
export function yearRange(year: number | 'last', today: string): [string, string] {
  if (year === 'last') return [addDays(today, -364), today];
  return [`${year}-01-01`, `${year}-12-31`];
}

/** Rows of a month calendar (Sunday first); days outside the month are null. */
export function monthGrid(month: string): Week[] {
  const first = `${month}-01`;
  const next =
    +month.slice(5, 7) === 12 ? `${+month.slice(0, 4) + 1}-01-01` : `${month.slice(0, 5)}${pad(+month.slice(5, 7) + 1)}-01`;
  const last = addDays(next, -1);
  return weekGrid(first, last); // each "week" is a row here
}

/** 0 for none, then 1–4 by share of the busiest day, so the darkest step always means "your busiest". */
export function level(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil((count / max) * 4)));
}

/** Years that have at least one application, newest first, always including the current one. */
export function activeYears(days: Map<string, number>, today: string): number[] {
  const ys = new Set([+today.slice(0, 4)]);
  for (const d of days.keys()) ys.add(+d.slice(0, 4));
  return [...ys].sort((a, b) => b - a);
}
