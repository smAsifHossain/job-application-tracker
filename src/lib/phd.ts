/**
 * The PhD tracker: one row per PhD position, kept in its own Google Sheet, apart from job applications.
 * Columns are matched by header, so their order in the sheet doesn't matter.
 */
import { daysBetween } from './dates';

export interface Phd {
  /** Unique within the app: `${tab}:${id}` */
  key: string;
  /** The sheet tab the row lives in (e.g. "Europe"). */
  tab: string;
  id: string;
  priority: string;
  fit: string;
  status: string;
  /** ISO date or '' */
  appliedOn: string;
  country: string;
  institution: string;
  ranking: string;
  rankingLink: string;
  category: string;
  position: string;
  /** The position's posting, behind the Position cell. */
  link: string;
  /** ISO date or '' */
  deadline: string;
  /** Worked out by the sheet from the deadline, e.g. "10 days left · Urgent". */
  daysLeft: string;
  supervisor: string;
  /** 1-based row in the sheet when loaded (0 in sample data). */
  row: number;
}

export const PHD_FIELDS = [
  'id',
  'priority',
  'fit',
  'status',
  'appliedOn',
  'country',
  'institution',
  'ranking',
  'rankingLink',
  'category',
  'position',
  'link',
  'deadline',
  'supervisor',
] as const;
export type PhdField = (typeof PHD_FIELDS)[number];
export type PhdDraft = Pick<Phd, PhdField> & { tab: string };

/** Sheet columns. Links live inside the Position and Ranking cells, so they have no column of their own. */
export type PhdColumn = Exclude<PhdField, 'link' | 'rankingLink'> | 'daysLeft';

/** Header text for new sheets, and how existing headers are recognised (exact, or starting with). */
export const PHD_HEADERS: Record<PhdColumn, { title: string; match: string[]; prefix?: string[] }> = {
  id: { title: 'ID', match: ['id', 'position id'] },
  priority: { title: 'Priority', match: ['priority'] },
  fit: { title: 'Personal Fit', match: ['personal fit', 'fit'] },
  status: { title: 'Application Status', match: ['application status', 'status'] },
  appliedOn: { title: 'Application Date', match: ['application date', 'applied on', 'date applied'] },
  country: { title: 'Country', match: ['country'] },
  institution: { title: 'Institution', match: ['institution', 'university'] },
  ranking: { title: 'Ranking', match: ['ranking'], prefix: ['ranking'] },
  category: { title: 'Category', match: ['category', 'field', 'area'] },
  position: { title: 'Position', match: ['position', 'title'] },
  deadline: { title: 'Deadline', match: ['deadline'] },
  daysLeft: { title: 'Days Left / Status', match: ['days left / status', 'days left'], prefix: ['days left'] },
  supervisor: { title: 'Supervisor / Email', match: ['supervisor / email', 'supervisor', 'contact'], prefix: ['supervisor'] },
};

/** The column order used when Job Ledger makes a PhD tab itself. */
export const PHD_COLUMN_ORDER: PhdColumn[] = [
  'id',
  'priority',
  'fit',
  'status',
  'appliedOn',
  'country',
  'institution',
  'ranking',
  'category',
  'position',
  'deadline',
  'daysLeft',
  'supervisor',
];

export function matchHeader(header: string): PhdColumn | null {
  const h = header.trim().toLowerCase();
  if (!h) return null;
  for (const [k, def] of Object.entries(PHD_HEADERS) as [PhdColumn, (typeof PHD_HEADERS)[PhdColumn]][]) {
    if (def.match.includes(h) || def.prefix?.some((p) => h.startsWith(p))) return k;
  }
  return null;
}

// ---------- choices ----------

export const PHD_STATUSES = [
  'Need to Apply',
  'Preparing',
  'Applied',
  'Under Review',
  'Interview',
  'Waitlisted',
  'Offer',
  'Accepted',
  'Rejected',
  'Withdrawn',
  'Canceled',
  'Not Pursuing',
];
export const PRIORITIES = ['High', 'Medium', 'Low'];
export const FITS = ['Exceptional', 'Very Strong', 'Strong', 'Moderate', 'Weak'];

/** Dropdown choices, read from the sheet's own dropdowns when it has them. */
export interface PhdOptions {
  status: string[];
  priority: string[];
  fit: string[];
  country: string[];
  /** Columns whose dropdown rejects anything not on the list. */
  strict: Partial<Record<'status' | 'priority' | 'fit' | 'country', boolean>>;
}

export const defaultOptions = (rows: Phd[] = []): PhdOptions => ({
  status: PHD_STATUSES,
  priority: PRIORITIES,
  fit: FITS,
  country: [...new Set(rows.map((r) => r.country).filter(Boolean))].sort(),
  strict: {},
});

/** Not applied yet. */
export const UNAPPLIED = new Set(['Need to Apply', 'Preparing']);
/** Sent, whatever happened after. */
export const SUBMITTED = new Set(['Applied', 'Under Review', 'Interview', 'Waitlisted', 'Offer', 'Accepted', 'Rejected']);
/** Dropped before or after applying. */
export const DROPPED = new Set(['Withdrawn', 'Canceled', 'Not Pursuing']);

// ---------- deadlines ----------

/** Days until the deadline (negative once it has passed), or null when there is none. */
export function daysLeft(deadline: string, today: string): number | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(deadline) ? daysBetween(today, deadline) : null;
}

/** The same text the sheet's "Days Left / Status" formula shows. */
export function daysLeftText(deadline: string, today: string): string {
  const n = daysLeft(deadline, today);
  if (n == null) return 'Rolling / verify';
  if (n < 0) return `Expired · ${-n} days ago`;
  if (n === 0) return 'Due today · Critical';
  return `${n} days left · ${n <= 3 ? 'Critical' : n <= 14 ? 'Urgent' : 'Open'}`;
}

export type Urgency = 'critical' | 'urgent' | 'open' | 'expired' | 'none';
export function urgency(deadline: string, today: string): Urgency {
  const n = daysLeft(deadline, today);
  if (n == null) return 'none';
  if (n < 0) return 'expired';
  if (n <= 3) return 'critical';
  if (n <= 14) return 'urgent';
  return 'open';
}

// ---------- filters and sorting ----------

export type When = 'soon' | 'overdue' | 'rolling' | 'open';
export interface PhdFilters {
  query: string;
  status: string | null;
  country: string | null;
  priority: string | null;
  /** soon: unapplied, due within 14 days · overdue: unapplied, deadline passed · rolling: unapplied, no deadline · open: unapplied */
  when: When | null;
  tab: string | null;
}
export const emptyPhdFilters: PhdFilters = { query: '', status: null, country: null, priority: null, when: null, tab: null };

export function matchesWhen(p: Phd, when: When, today: string): boolean {
  if (!UNAPPLIED.has(p.status)) return false;
  const n = daysLeft(p.deadline, today);
  if (when === 'open') return true;
  if (when === 'rolling') return n == null;
  if (when === 'overdue') return n != null && n < 0;
  return n != null && n >= 0 && n <= 14;
}

export function filterPhds(rows: Phd[], f: PhdFilters, today: string): Phd[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter(
    (p) =>
      (!f.status || p.status === f.status) &&
      (!f.country || p.country === f.country) &&
      (!f.priority || p.priority === f.priority) &&
      (!f.tab || p.tab === f.tab) &&
      (!f.when || matchesWhen(p, f.when, today)) &&
      (!q ||
        [p.id, p.institution, p.position, p.category, p.country, p.supervisor, p.status].some((v) => v.toLowerCase().includes(q))),
  );
}

export type PhdSortKey = 'deadline' | 'institution' | 'position' | 'country' | 'priority' | 'status' | 'appliedOn';
export interface PhdSort {
  key: PhdSortKey;
  dir: 'asc' | 'desc';
}
export const defaultPhdSort: PhdSort = { key: 'deadline', dir: 'asc' };

const rankOf = (list: string[], v: string) => {
  const i = list.indexOf(v);
  return i < 0 ? list.length : i;
};

/**
 * Deadline order puts what's coming up first: upcoming deadlines soonest first, then
 * positions with no fixed deadline, then deadlines that have passed (most recent first).
 */
export function sortPhds(rows: Phd[], s: PhdSort, today: string): Phd[] {
  const dir = s.dir === 'asc' ? 1 : -1;
  const deadlineKey = (p: Phd): [number, number] => {
    const n = daysLeft(p.deadline, today);
    if (n == null) return [1, 0];
    return n >= 0 ? [0, n] : [2, -n];
  };
  const cmp = (a: Phd, b: Phd): number => {
    switch (s.key) {
      case 'deadline': {
        const [ga, na] = deadlineKey(a);
        const [gb, nb] = deadlineKey(b);
        return ga - gb || na - nb;
      }
      case 'priority':
        return rankOf(PRIORITIES, a.priority) - rankOf(PRIORITIES, b.priority);
      case 'status':
        return rankOf(PHD_STATUSES, a.status) - rankOf(PHD_STATUSES, b.status);
      case 'appliedOn':
        return (a.appliedOn || '0').localeCompare(b.appliedOn || '0');
      default:
        return a[s.key].localeCompare(b[s.key], undefined, { sensitivity: 'base' });
    }
  };
  // Ties keep a sensible order: high priority, then institution.
  return [...rows].sort(
    (a, b) =>
      cmp(a, b) * dir ||
      rankOf(PRIORITIES, a.priority) - rankOf(PRIORITIES, b.priority) ||
      a.institution.localeCompare(b.institution),
  );
}

// ---------- counts for the dashboard ----------

export interface PhdHeadline {
  total: number;
  institutions: number;
  countries: number;
  needToApply: number;
  preparing: number;
  submitted: number;
  dueSoon: number;
  overdue: number;
  rolling: number;
  highUnapplied: number;
  underReview: number;
  interviews: number;
  offers: number;
  rejected: number;
  dropped: number;
  appliedThisMonth: number;
}

export function phdHeadline(rows: Phd[], today: string): PhdHeadline {
  const month = today.slice(0, 7);
  const count = (fn: (p: Phd) => boolean) => rows.filter(fn).length;
  return {
    total: rows.length,
    institutions: new Set(rows.map((r) => r.institution.split(' — ')[0].trim()).filter(Boolean)).size,
    countries: new Set(rows.map((r) => r.country).filter(Boolean)).size,
    needToApply: count((p) => p.status === 'Need to Apply'),
    preparing: count((p) => p.status === 'Preparing'),
    submitted: count((p) => SUBMITTED.has(p.status)),
    dueSoon: count((p) => matchesWhen(p, 'soon', today)),
    overdue: count((p) => matchesWhen(p, 'overdue', today)),
    rolling: count((p) => matchesWhen(p, 'rolling', today)),
    highUnapplied: count((p) => UNAPPLIED.has(p.status) && p.priority === 'High'),
    underReview: count((p) => p.status === 'Under Review' || p.status === 'Waitlisted'),
    interviews: count((p) => p.status === 'Interview'),
    offers: count((p) => p.status === 'Offer' || p.status === 'Accepted'),
    rejected: count((p) => p.status === 'Rejected'),
    dropped: count((p) => DROPPED.has(p.status)),
    appliedThisMonth: count((p) => SUBMITTED.has(p.status) && p.appliedOn.startsWith(month)),
  };
}

export interface CountRow {
  key: string;
  count: number;
}

/** How many rows have each value, in the order given, then any others by size. */
export function countByField(rows: Phd[], field: 'status' | 'country' | 'priority' | 'fit', order: string[] = []): CountRow[] {
  const m = new Map<string, number>();
  for (const k of order) m.set(k, 0);
  for (const r of rows) {
    const v = r[field].trim() || 'Not set';
    m.set(v, (m.get(v) ?? 0) + 1);
  }
  const known = order.map((k) => ({ key: k, count: m.get(k) ?? 0 }));
  const rest = [...m.entries()]
    .filter(([k]) => !order.includes(k))
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return [...known, ...rest];
}

/** Unapplied positions with a deadline coming up, soonest first. */
export function upcoming(rows: Phd[], today: string, n = 8): Phd[] {
  return sortPhds(
    rows.filter((p) => UNAPPLIED.has(p.status) && (daysLeft(p.deadline, today) ?? -1) >= 0),
    defaultPhdSort,
    today,
  ).slice(0, n);
}

/** A unique ID for a new row: PHD-001, PHD-002… */
export function nextPhdId(ids: string[]): string {
  let max = 0;
  for (const id of ids) {
    const m = id.match(/^PHD-(\d+)$/i);
    if (m) max = Math.max(max, +m[1]);
  }
  return `PHD-${String(max + 1).padStart(3, '0')}`;
}

export const phdKey = (tab: string, id: string) => `${tab}:${id}`;

export function phdDraftOf(p: Phd): PhdDraft {
  const d = { tab: p.tab } as PhdDraft;
  for (const k of PHD_FIELDS) d[k] = p[k];
  return d;
}

/** Someone changed the same cells in the sheet after the app loaded them. */
export class PhdConflictError extends Error {
  constructor(public fields: PhdField[]) {
    super('This position was changed in the sheet after you opened it.');
    this.name = 'PhdConflictError';
  }
}

export interface PhdData {
  rows: Phd[];
  options: PhdOptions;
  /** Tabs holding positions, in sheet order. New rows go in the first unless another is picked. */
  tabs: string[];
}

export interface PhdStore {
  readonly kind: 'sheets' | 'demo';
  load(): Promise<PhdData>;
  /** Returns the ID the new row was saved with. */
  create(draft: PhdDraft): Promise<string>;
  update(original: Phd, draft: PhdDraft, force?: boolean): Promise<void>;
  remove(p: Phd): Promise<void>;
}
